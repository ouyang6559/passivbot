"""Cookie authentication for the read-only monitor dashboard."""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import os
import time
from pathlib import Path
from urllib.parse import urlsplit
from aiohttp import web

from monitor_auth_users import DUMMY_HASH, MonitorUsersError, load_users, verify_password

COOKIE_NAME = "pb_monitor_session"
AUTH_ORIGINS_KEY = web.AppKey("monitor_auth_allowed_origins", frozenset)
SESSION_SECONDS = 8 * 60 * 60
REMEMBER_SESSION_SECONDS = 30 * 24 * 60 * 60
_PUBLIC_PATHS = {
    "/dashboard", "/dashboard/assets/dashboard.css", "/dashboard/assets/dashboard.js",
    "/auth/status", "/auth/login", "/branding",
}
_login_failures: dict[str, list[float]] = {}
_LOGIN_WINDOW_SECONDS = 60.0
_LOGIN_ATTEMPTS = 5


def _same_origin_request(request: web.Request) -> bool:
    origin_value = request.headers.get("Origin", "")
    try:
        origin = urlsplit(origin_value)
        if origin.scheme not in {"http", "https"} or not origin.hostname or origin.path or origin.query or origin.fragment:
            return False
        port = origin.port or (443 if origin.scheme == "https" else 80)
        origin_key = (origin.scheme, origin.hostname.lower(), port)
        request_host = urlsplit("//" + request.host)
        request_port = request_host.port or (443 if origin.scheme == "https" else 80)
        return (
            origin_key in request.app[AUTH_ORIGINS_KEY]
            and origin.hostname.lower() == (request_host.hostname or "").lower()
            and port == request_port
        )
    except (ValueError, KeyError):
        return False


def _credentials() -> tuple[str, str]:
    return os.environ.get("PB_MONITOR_USERNAME", "").strip(), os.environ.get("PB_MONITOR_PASSWORD", "")


def auth_enabled() -> bool:
    username, password = _credentials()
    return bool(os.environ.get("PB_MONITOR_USERS_FILE", "").strip() or username or password)


def _accounts() -> tuple[dict[str, str], bool]:
    users_file = os.environ.get("PB_MONITOR_USERS_FILE", "").strip()
    if users_file:
        try:
            return load_users(Path(users_file).expanduser()), True
        except MonitorUsersError:
            raise web.HTTPServiceUnavailable(text="Monitor login accounts are unavailable") from None
    username, password = _credentials()
    return ({username: password} if username and password else {}), False


def _signing_key(username: str, password: str) -> bytes:
    return hashlib.sha256(("passivbot-monitor\0" + username + "\0" + password).encode()).digest()


def _encode(payload: dict, signing_key: bytes) -> str:
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode()
    body = base64.urlsafe_b64encode(raw).rstrip(b"=")
    signature = hmac.new(signing_key, body, hashlib.sha256).digest()
    return (body + b"." + base64.urlsafe_b64encode(signature).rstrip(b"=")).decode()


def authenticated(request: web.Request) -> bool:
    if not auth_enabled():
        return True
    accounts, _ = _accounts()
    try:
        body, signature = request.cookies.get(COOKIE_NAME, "").split(".", 1)
        payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        username = payload.get("sub")
        password = accounts.get(username) if isinstance(username, str) else None
        if password is None:
            return False
        expected = hmac.new(_signing_key(username, password), body.encode(), hashlib.sha256).digest()
        actual = base64.urlsafe_b64decode(signature + "=" * (-len(signature) % 4))
        if not hmac.compare_digest(expected, actual):
            return False
        return payload.get("sub") == username and int(payload.get("exp", 0)) > int(time.time())
    except (ValueError, TypeError, AttributeError, OverflowError, binascii.Error):
        return False


@web.middleware
async def auth_middleware(request: web.Request, handler):
    if request.path in _PUBLIC_PATHS or request.method == "OPTIONS":
        return await handler(request)
    if not authenticated(request):
        raise web.HTTPUnauthorized(text="Authentication required")
    return await handler(request)


async def status(request: web.Request) -> web.Response:
    response = web.json_response({"required": auth_enabled(), "authenticated": authenticated(request)})
    response.headers["Cache-Control"] = "no-store"
    return response


async def login(request: web.Request) -> web.Response:
    accounts, hashed = _accounts()
    if not accounts:
        raise web.HTTPServiceUnavailable(text="Monitor login is not configured")
    try:
        if not _same_origin_request(request):
            raise web.HTTPForbidden(text="Login must come from this monitor origin")
        origin_scheme = urlsplit(request.headers["Origin"]).scheme
        payload = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise web.HTTPBadRequest(text="Invalid login request")
    supplied_user = str(payload.get("username", "")) if isinstance(payload, dict) else ""
    supplied_password = str(payload.get("password", "")) if isinstance(payload, dict) else ""
    # Strict boolean check: only an explicit JSON true opts into the long session.
    remember = isinstance(payload, dict) and payload.get("remember") is True
    now = time.monotonic()
    client = request.remote or "unknown"
    failures = [stamp for stamp in _login_failures.get(client, []) if now - stamp < _LOGIN_WINDOW_SECONDS]
    if len(failures) >= _LOGIN_ATTEMPTS:
        raise web.HTTPTooManyRequests(text="Too many login attempts", headers={"Retry-After": "60"})
    password = accounts.get(supplied_user)
    valid = (
        verify_password(supplied_password, password or DUMMY_HASH) if hashed
        else hmac.compare_digest(supplied_password.encode(), (password or "").encode())
    )
    if password is None or not valid:
        failures.append(now)
        _login_failures[client] = failures
        if len(_login_failures) > 4096:
            oldest_client = min(_login_failures, key=lambda key: _login_failures[key][-1])
            _login_failures.pop(oldest_client, None)
        raise web.HTTPUnauthorized(text="Invalid username or password")
    _login_failures.pop(client, None)
    session_seconds = REMEMBER_SESSION_SECONDS if remember else SESSION_SECONDS
    response = web.json_response({"ok": True})
    response.set_cookie(
        COOKIE_NAME,
        _encode(
            {"sub": supplied_user, "exp": int(time.time()) + session_seconds},
            _signing_key(supplied_user, password),
        ),
        max_age=session_seconds,
        httponly=True,
        secure=origin_scheme == "https"
        or os.environ.get("PB_MONITOR_COOKIE_SECURE", "0").lower() in {"1", "true", "yes"},
        samesite="Strict",
        path="/",
    )
    response.headers["Cache-Control"] = "no-store"
    return response


async def logout(request: web.Request) -> web.Response:
    if not _same_origin_request(request):
        raise web.HTTPForbidden(text="Logout must come from this monitor origin")
    response = web.json_response({"ok": True})
    origin_scheme = urlsplit(request.headers["Origin"]).scheme
    response.del_cookie(
        COOKIE_NAME,
        path="/",
        httponly=True,
        secure=origin_scheme == "https"
        or os.environ.get("PB_MONITOR_COOKIE_SECURE", "0").lower() in {"1", "true", "yes"},
        samesite="Strict",
    )
    response.headers["Cache-Control"] = "no-store"
    return response
