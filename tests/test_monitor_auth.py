"""Offline multi-login, password-file and session regressions; no sockets or exchange I/O."""
import asyncio
import base64
import json

import pytest
from aiohttp import web
from aiohttp.test_utils import make_mocked_request

import monitor_auth as auth
import monitor_relay
from monitor_auth_users import MonitorUsersError, hash_password, load_users, save_users, verify_password
from tools import monitor_users


@pytest.fixture(autouse=True)
def clean_auth(monkeypatch):
    for key in ("PB_MONITOR_USERNAME", "PB_MONITOR_PASSWORD", "PB_MONITOR_USERS_FILE"):
        monkeypatch.delenv(key, raising=False)
    auth._login_failures.clear()


@pytest.fixture(scope="module")
def hashes():
    return {"alice": hash_password("alice-password"), "bob": hash_password("bob-password")}


@pytest.fixture
def users_file(tmp_path, monkeypatch, hashes):
    path = tmp_path / "private" / "users.json"
    save_users(path, hashes)
    monkeypatch.setenv("PB_MONITOR_USERS_FILE", str(path))
    return path


def request(path="/snapshot", *, cookie=None, payload=None, origin="http://localhost:8765"):
    app = web.Application()
    app[auth.AUTH_ORIGINS_KEY] = frozenset({("http", "localhost", 8765)})
    headers = {"Host": "localhost:8765", "Origin": origin}
    if cookie is not None:
        headers["Cookie"] = f"{auth.COOKIE_NAME}={cookie}"
    req = make_mocked_request("POST" if payload is not None else "GET", path, headers=headers, app=app)
    if payload is not None:
        req._read_bytes = json.dumps(payload).encode()
    return req


async def login(username, password):
    response = await auth.login(request("/auth/login", payload={"username": username, "password": password}))
    return response.cookies[auth.COOKIE_NAME].value


def test_hashes_are_salted_and_file_never_contains_plaintext(tmp_path, hashes):
    encoded = hash_password("alice-password")
    assert encoded != hashes["alice"]
    assert verify_password("alice-password", encoded)
    assert not verify_password("wrong-password", encoded)
    path = tmp_path / "users.json"
    save_users(path, hashes)
    assert "alice-password" not in path.read_text()
    assert path.stat().st_mode & 0o777 == 0o600
    assert load_users(path) == hashes


@pytest.mark.asyncio
async def test_multiple_accounts_log_in_independently(users_file):
    alice, bob = await asyncio.gather(login("alice", "alice-password"), login("bob", "bob-password"))
    assert alice != bob
    assert auth.authenticated(request(cookie=alice))
    assert auth.authenticated(request(cookie=bob))
    for username, password in [("alice", "bob-password"), ("missing", "alice-password")]:
        with pytest.raises(web.HTTPUnauthorized):
            await login(username, password)


@pytest.mark.asyncio
async def test_reset_and_delete_revoke_only_the_affected_account(users_file, hashes):
    alice, bob = await login("alice", "alice-password"), await login("bob", "bob-password")
    users = load_users(users_file)
    users["alice"] = hash_password("new-alice-password")
    save_users(users_file, users)
    assert not auth.authenticated(request(cookie=alice))
    assert auth.authenticated(request(cookie=bob))
    assert auth.authenticated(request(cookie=await login("alice", "new-alice-password")))
    del users["bob"]
    save_users(users_file, users)
    assert not auth.authenticated(request(cookie=bob))
    with pytest.raises(web.HTTPUnauthorized):
        await login("bob", "bob-password")


@pytest.mark.asyncio
async def test_invalid_expired_or_other_users_signature_is_rejected(users_file, hashes):
    key = auth._signing_key("alice", hashes["alice"])
    expired = auth._encode({"sub": "alice", "exp": 0}, key)
    other = auth._encode({"sub": "bob", "exp": 9_999_999_999}, key)
    for cookie in (expired, other, "invalid", "e30.invalid", "W10.invalid"):
        assert not auth.authenticated(request(cookie=cookie))
    cookie = await login("alice", "alice-password")
    body, signature = cookie.split(".")
    payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
    payload["sub"] = "bob"
    tampered = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=") + "." + signature
    assert not auth.authenticated(request(cookie=tampered))


@pytest.mark.asyncio
@pytest.mark.parametrize("contents", [None, "bad json", "{}", '{"version":1,"users":{"alice":"plaintext"}}'])
async def test_configured_but_broken_file_never_disables_auth(tmp_path, monkeypatch, contents):
    path = tmp_path / "users.json"
    if contents is not None:
        path.write_text(contents)
    monkeypatch.setenv("PB_MONITOR_USERS_FILE", str(path))
    monkeypatch.setenv("PB_MONITOR_USERNAME", "legacy")
    monkeypatch.setenv("PB_MONITOR_PASSWORD", "legacy-password")
    assert auth.auth_enabled()
    with pytest.raises(web.HTTPServiceUnavailable):
        auth.authenticated(request())
    with pytest.raises(web.HTTPServiceUnavailable):
        await login("legacy", "legacy-password")


@pytest.mark.asyncio
async def test_empty_file_keeps_login_required(users_file):
    save_users(users_file, {})
    assert auth.auth_enabled()
    assert not auth.authenticated(request())
    with pytest.raises(web.HTTPServiceUnavailable):
        await login("alice", "alice-password")


@pytest.mark.asyncio
async def test_legacy_single_login_and_unconfigured_mode_remain_compatible(monkeypatch):
    assert not auth.auth_enabled()
    assert auth.authenticated(request())
    monkeypatch.setenv("PB_MONITOR_USERNAME", "legacy")
    assert auth.auth_enabled()
    assert not auth.authenticated(request())
    monkeypatch.setenv("PB_MONITOR_PASSWORD", "legacy-password")
    cookie = await login("legacy", "legacy-password")
    assert auth.authenticated(request(cookie=cookie))
    monkeypatch.setenv("PB_MONITOR_PASSWORD", "changed-password")
    assert not auth.authenticated(request(cookie=cookie))


@pytest.mark.asyncio
async def test_origin_cookie_logout_and_throttling(users_file):
    with pytest.raises(web.HTTPForbidden):
        await auth.login(request("/auth/login", payload={}, origin="https://foreign.example"))
    response = await auth.login(request("/auth/login", payload={"username":"alice", "password":"alice-password"}))
    cookie = response.cookies[auth.COOKIE_NAME]
    assert cookie["httponly"] and cookie["samesite"] == "Strict"
    logged_out = await auth.logout(request("/auth/logout", cookie=cookie.value))
    assert logged_out.cookies[auth.COOKIE_NAME]["max-age"] == "0"
    for _ in range(5):
        with pytest.raises(web.HTTPUnauthorized):
            await login("alice", "wrong-password")
    with pytest.raises(web.HTTPTooManyRequests):
        await login("alice", "alice-password")


@pytest.mark.asyncio
async def test_remember_me_extends_session_to_30_days(users_file):
    import time as time_module

    def cookie_payload(value):
        body = value.split(".", 1)[0]
        return json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))

    remembered = await auth.login(
        request("/auth/login", payload={"username": "alice", "password": "alice-password", "remember": True})
    )
    cookie = remembered.cookies[auth.COOKIE_NAME]
    assert int(cookie["max-age"]) == auth.REMEMBER_SESSION_SECONDS
    assert cookie_payload(cookie.value)["exp"] > int(time_module.time()) + 29 * 24 * 3600
    assert auth.authenticated(request(cookie=cookie.value))

    # Truthy non-boolean values must not silently opt into the long session.
    sloppy = await auth.login(
        request("/auth/login", payload={"username": "bob", "password": "bob-password", "remember": "yes"})
    )
    assert int(sloppy.cookies[auth.COOKIE_NAME]["max-age"]) == auth.SESSION_SECONDS

    default = await auth.login(
        request("/auth/login", payload={"username": "alice", "password": "alice-password"})
    )
    assert int(default.cookies[auth.COOKIE_NAME]["max-age"]) == auth.SESSION_SECONDS
    assert auth.authenticated(request(cookie=default.cookies[auth.COOKIE_NAME].value))


@pytest.mark.asyncio
@pytest.mark.parametrize("path", ["/health", "/snapshot", "/pnl_stats", "/ws", "/containers"])
async def test_all_data_routes_stay_protected(users_file, path):
    async def handler(req):
        return web.Response(text="ok")
    with pytest.raises(web.HTTPUnauthorized):
        await auth.auth_middleware(request(path), handler)
    result = await auth.auth_middleware(request(path, cookie=await login("bob", "bob-password")), handler)
    assert result.status == 200


@pytest.mark.asyncio
@pytest.mark.parametrize("change", ["reset", "delete"])
@pytest.mark.parametrize("idle", [False, True])
async def test_account_change_closes_existing_stream(users_file, monkeypatch, tmp_path, change, idle):
    from test_monitor_relay import FakeWebSocket, _make_monitor_root
    cookie = await login("alice", "alice-password")
    app = monitor_relay.create_monitor_relay_app(monitor_root=str(_make_monitor_root(tmp_path)))
    relay = app[monitor_relay.RELAY_APP_KEY]
    socket = FakeWebSocket(close_after_messages=100)
    monkeypatch.setattr(monitor_relay.web, "WebSocketResponse", lambda **_: socket)
    monkeypatch.setattr(monitor_relay, "_WS_AUTH_RECHECK_SECONDS", 0.01)
    req = make_mocked_request("GET", "/ws", headers={"Cookie":f"{auth.COOKIE_NAME}={cookie}"}, app=app)
    task = asyncio.create_task(monitor_relay._handle_ws(req))
    try:
        for _ in range(100):
            if relay._subscribers:
                break
            await asyncio.sleep(0.01)
        assert relay._subscribers
        users = load_users(users_file)
        if change == "delete":
            del users["alice"]
        else:
            users["alice"] = hash_password("changed-password")
        save_users(users_file, users)
        if not idle:
            await relay._broadcast(("bybit", "user01"), {"type":"event", "payload":{"private":True}})
        await asyncio.wait_for(task, timeout=1)
        assert socket.closed
        assert len(socket.messages) == 1  # Initial snapshot only.
        assert not relay._subscribers
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)


def test_account_command_creates_resets_lists_and_deletes_without_secrets(tmp_path, monkeypatch, capsys):
    path = tmp_path / "users.json"
    monkeypatch.setattr(monitor_users.getpass, "getpass", lambda _: "private-password")
    monitor_users.main(["--file", str(path), "set", "alice"])
    first = load_users(path)["alice"]
    monitor_users.main(["--file", str(path), "set", "alice"])
    assert load_users(path)["alice"] != first
    monitor_users.main(["--file", str(path), "list"])
    output = capsys.readouterr().out
    assert "alice" in output and "private-password" not in output and "pbkdf2" not in output
    monitor_users.main(["--file", str(path), "delete", "alice"])
    assert load_users(path) == {}
    assert not path.with_name(path.name + ".lock").exists()


def test_account_command_rejects_mismatch_and_concurrent_update(tmp_path, monkeypatch):
    path = tmp_path / "users.json"
    answers = iter(["password-one", "password-two"])
    monkeypatch.setattr(monitor_users.getpass, "getpass", lambda _: next(answers))
    with pytest.raises(SystemExit):
        monitor_users.main(["--file", str(path), "set", "alice"])
    assert not path.exists()
    monkeypatch.setattr(monitor_users.getpass, "getpass", lambda _: "valid-password")
    lock = path.with_name(path.name + ".lock")
    lock.touch()
    with pytest.raises(SystemExit):
        monitor_users.main(["--file", str(path), "set", "alice"])
    assert lock.exists() and not path.exists()


def test_public_cli_lists_accounts(users_file, capsys):
    from passivbot_cli.main import main
    assert main(["tool", "monitor-users", "list"]) == 0
    assert capsys.readouterr().out.splitlines() == ["alice", "bob"]
