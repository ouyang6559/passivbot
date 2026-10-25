"""Operator-customizable dashboard branding for the monitor relay.

Server-side only: the relay reads brand name, short mark and an optional logo
URL from the environment and exposes them through the public ``GET /branding``
endpoint so the login gate and top bar can render operator branding before
authentication. Values are operator-supplied deployment configuration; the
dashboard treats them as inert display data (logo URL must be an http(s) or
data:image URL).
"""

from __future__ import annotations

import os
from typing import Any, Optional

from aiohttp import web

DEFAULT_BRAND_NAME = "Passivbot Monitor"
DEFAULT_BRAND_MARK = "PB"

BRANDING_APP_KEY = web.AppKey("monitor_branding", dict)


def _clean(value: Optional[str], *, limit: int) -> str:
    if not value:
        return ""
    return value.strip()[:limit]


def _safe_logo_url(value: str) -> str:
    lowered = value.lower()
    if lowered.startswith("https://") or lowered.startswith("http://") or lowered.startswith("data:image/"):
        return value
    return ""


def resolve_branding() -> dict[str, Any]:
    """Read branding overrides from the environment with bounded validation."""
    name = _clean(os.environ.get("PB_MONITOR_BRAND_NAME"), limit=64) or DEFAULT_BRAND_NAME
    mark = _clean(os.environ.get("PB_MONITOR_BRAND_MARK"), limit=4) or DEFAULT_BRAND_MARK
    logo_url = _safe_logo_url(_clean(os.environ.get("PB_MONITOR_BRAND_LOGO"), limit=2048))
    return {
        "name": name,
        "mark": mark,
        "logo_url": logo_url or None,
        "customized": name != DEFAULT_BRAND_NAME or mark != DEFAULT_BRAND_MARK or bool(logo_url),
    }


def apply_branding(app: web.Application) -> None:
    app[BRANDING_APP_KEY] = resolve_branding()


async def branding_handler(request: web.Request) -> web.Response:
    response = web.json_response(request.app[BRANDING_APP_KEY])
    response.headers["Cache-Control"] = "no-store"
    return response
