"""Opt-in lifecycle controls for the two Compose-managed live containers."""
from __future__ import annotations

import asyncio
import json
import logging
import os
from urllib.parse import quote

from aiohttp import ClientError, ClientSession, ClientTimeout, UnixConnector, web

from monitor_auth import _same_origin_request, auth_enabled

_SERVICE_NAMES = (
    "passivbot-live-01-local",
    "passivbot-live-01-hub",
    "passivbot-live-02-local",
    "passivbot-live-02-hub",
)
_EXPECTED_NAMES = {
    "passivbot-live-01-local": "passivbot-live-01",
    "passivbot-live-01-hub": "passivbot-live-01",
    "passivbot-live-02-local": "passivbot-live-02",
    "passivbot-live-02-hub": "passivbot-live-02",
}
_SERVICE_LOCKS = {name: asyncio.Lock() for name in _SERVICE_NAMES}
SERVICE = "MonitorContainerControl"


def _control_enabled() -> bool:
    return os.environ.get("PB_MONITOR_DOCKER_CONTROL", "0").lower() in {"1", "true", "yes"}


def _socket_path() -> str:
    return os.environ.get("PB_DOCKER_SOCKET_PATH", "/run/docker.sock")


async def _request(method: str, path: str, *, payload: dict | None = None) -> tuple[int, object]:
    connector = UnixConnector(path=_socket_path())
    timeout = ClientTimeout(total=35)
    async with ClientSession(connector=connector, timeout=timeout) as session:
        async with session.request(method, "http://docker/v1.41" + path, json=payload) as response:
            if response.status in {204, 304}:
                return response.status, None
            try:
                data = await response.json()
            except (ValueError, json.JSONDecodeError):
                data = await response.text()
            return response.status, data


async def _find_service(service: str) -> dict | None:
    filters = json.dumps({"label": [f"com.docker.compose.service={service}"]}, separators=(",", ":"))
    status, rows = await _request("GET", "/containers/json?all=1&filters=" + quote(filters, safe=""))
    if status != 200 or not isinstance(rows, list):
        raise RuntimeError("Docker could not list the managed container")
    for row in rows:
        labels = row.get("Labels") or {}
        names = [str(name).lstrip("/") for name in row.get("Names", [])]
        if (
            labels.get("com.docker.compose.service") == service
            and _EXPECTED_NAMES[service] in names
        ):
            return row
    return None


def _require_control(request: web.Request) -> None:
    if not _control_enabled():
        raise web.HTTPServiceUnavailable(text="Container controls are disabled")
    if not auth_enabled():
        raise web.HTTPServiceUnavailable(text="Configure monitor login before enabling container controls")
    if not os.path.exists(_socket_path()):
        raise web.HTTPServiceUnavailable(text="Docker socket is not available")


async def list_containers(request: web.Request) -> web.Response:
    if not _control_enabled():
        return web.json_response({"enabled": False, "containers": []})
    if not auth_enabled():
        raise web.HTTPServiceUnavailable(text="Configure monitor login before enabling container controls")
    result = []
    try:
        for service in _SERVICE_NAMES:
            row = await _find_service(service)
            result.append({
                "service": service,
                "name": _EXPECTED_NAMES[service],
                "state": str(row.get("State", "unknown")) if row else "not_created",
                "status": str(row.get("Status", "")) if row else "",
                "exists": row is not None,
            })
    except (OSError, ClientError, RuntimeError) as exc:
        logging.warning("[%s] Docker status unavailable: %s", SERVICE, type(exc).__name__)
        raise web.HTTPServiceUnavailable(text="Docker status is unavailable") from exc
    response = web.json_response({"enabled": True, "containers": result})
    response.headers["Cache-Control"] = "no-store"
    return response


async def operate_container(request: web.Request) -> web.Response:
    _require_control(request)
    if not _same_origin_request(request):
        raise web.HTTPForbidden(text="Container actions must come from this monitor origin")
    service = request.match_info.get("service", "")
    action = request.match_info.get("action", "")
    if service not in _SERVICE_NAMES or action not in {"start", "stop"}:
        raise web.HTTPNotFound(text="Managed container action not found")
    async with _SERVICE_LOCKS[service]:
        try:
            row = await _find_service(service)
            if row is None:
                raise web.HTTPConflict(text="Container has not been created by Docker Compose")
            container_id = str(row.get("Id", ""))
            if not container_id:
                raise web.HTTPServiceUnavailable(text="Docker returned an invalid container identity")
            path = "/containers/" + quote(container_id, safe="/")
            if action == "start":
                status, _ = await _request("POST", path + "/start")
            else:
                status, _ = await _request("POST", path + "/stop?t=30")
            if status not in {204, 304}:
                logging.warning("[%s] Docker %s returned HTTP %s for allowlisted service %s", SERVICE, action, status, service)
                raise web.HTTPBadGateway(text="Docker could not complete the container action")
        except web.HTTPException:
            raise
        except (OSError, ClientError, RuntimeError) as exc:
            logging.warning("[%s] Docker action unavailable for %s: %s", SERVICE, service, type(exc).__name__)
            raise web.HTTPServiceUnavailable(text="Docker action is unavailable") from exc
    response = web.json_response({"ok": True, "service": service, "action": action})
    response.headers["Cache-Control"] = "no-store"
    return response
