"""Cookie authentication for the read-only monitor dashboard."""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import os
import time
from aiohttp import web

COOKIE_NAME = "pb_monitor_session"
SESSION_SECONDS = 8 * 60 * 60
_PUBLIC_PATHS = {
    "/dashboard", "/dashboard/assets/dashboard.css", "/dashboard/assets/dashboard.js",
    "/auth/status", "/auth/login",
}
_login_failures: dict[str, list[float]] = {}
_LOGIN_WINDOW_SECONDS = 60.0
_LOGIN_ATTEMPTS = 5


def _credentials() -> tuple[str, str]:
    return os.environ.get("PB_MONITOR_USERNAME", "").strip(), os.environ.get("PB_MONITOR_PASSWORD", "")


def auth_enabled() -> bool:
    username, password = _credentials()
    return bool(username or password)


def _signing_key() -> bytes:
    username, password = _credentials()
    return hashlib.sha256(("passivbot-monitor\0" + username + "\0" + password).encode()).digest()


def _encode(payload: dict) -> str:
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode()
    body = base64.urlsafe_b64encode(raw).rstrip(b"=")
    signature = hmac.new(_signing_key(), body, hashlib.sha256).digest()
    return (body + b"." + base64.urlsafe_b64encode(signature).rstrip(b"=")).decode()


def authenticated(request: web.Request) -> bool:
    if not auth_enabled():
        return True
    username, password = _credentials()
    if not username or not password:
        return False
    try:
        body, signature = request.cookies.get(COOKIE_NAME, "").split(".", 1)
        expected = hmac.new(_signing_key(), body.encode(), hashlib.sha256).digest()
        actual = base64.urlsafe_b64decode(signature + "=" * (-len(signature) % 4))
        if not hmac.compare_digest(expected, actual):
            return False
        payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        return payload.get("sub") == username and int(payload.get("exp", 0)) > int(time.time())
    except (ValueError, TypeError, AttributeError, binascii.Error):
        return False


@web.middleware
async def auth_middleware(request: web.Request, handler):
    if request.path in _PUBLIC_PATHS or request.method == "OPTIONS":
        return await handler(request)
    if not authenticated(request):
        raise web.HTTPUnauthorized(text="Authentication required")
    return await handler(request)


async def status(request: web.Request) -> web.Response:
    return web.json_response({"required": auth_enabled(), "authenticated": authenticated(request)})


async def login(request: web.Request) -> web.Response:
    username, password = _credentials()
    if not username or not password:
        raise web.HTTPServiceUnavailable(text="Monitor login is not configured")
    try:
        origin = request.headers.get("Origin", "")
        expected_origin = f"{request.scheme}://{request.host}"
        if origin != expected_origin:
            raise web.HTTPForbidden(text="Login must come from this monitor origin")
        payload = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise web.HTTPBadRequest(text="Invalid login request")
    supplied_user = str(payload.get("username", "")) if isinstance(payload, dict) else ""
    supplied_password = str(payload.get("password", "")) if isinstance(payload, dict) else ""
    now = time.monotonic()
    client = request.remote or "unknown"
    failures = [stamp for stamp in _login_failures.get(client, []) if now - stamp < _LOGIN_WINDOW_SECONDS]
    if len(failures) >= _LOGIN_ATTEMPTS:
        raise web.HTTPTooManyRequests(text="Too many login attempts", headers={"Retry-After": "60"})
    if not hmac.compare_digest(supplied_user.encode(), username.encode()) or not hmac.compare_digest(
        supplied_password.encode(), password.encode()
    ):
        failures.append(now)
        _login_failures[client] = failures
        raise web.HTTPUnauthorized(text="Invalid username or password")
    _login_failures.pop(client, None)
    response = web.json_response({"ok": True})
    response.set_cookie(
        COOKIE_NAME,
        _encode({"sub": username, "exp": int(time.time()) + SESSION_SECONDS}),
        max_age=SESSION_SECONDS,
        httponly=True,
        secure=request.scheme == "https" or os.environ.get("PB_MONITOR_COOKIE_SECURE", "0").lower() in {"1", "true", "yes"},
        samesite="Strict",
        path="/",
    )
    response.headers["Cache-Control"] = "no-store"
    return response


async def logout(request: web.Request) -> web.Response:
    if request.headers.get("Origin") != f"{request.scheme}://{request.host}":
        raise web.HTTPForbidden(text="Logout must come from this monitor origin")
    response = web.json_response({"ok": True})
    response.del_cookie(COOKIE_NAME, path="/", httponly=True, secure=request.scheme == "https", samesite="Strict")
    response.headers["Cache-Control"] = "no-store"
    return response
