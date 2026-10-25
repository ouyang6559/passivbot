"""Tests for operator-customizable dashboard branding."""

import json

import pytest
from aiohttp.test_utils import make_mocked_request

import monitor_auth
import monitor_branding
from monitor_branding import branding_handler, resolve_branding
from monitor_relay import create_monitor_relay_app


@pytest.mark.parametrize(
    "env, expected",
    [
        ({}, {"name": "Passivbot Monitor", "mark": "PB", "logo_url": None, "customized": False}),
        (
            {"PB_MONITOR_BRAND_NAME": " 欧阳量化 ", "PB_MONITOR_BRAND_MARK": "oy"},
            {"name": "欧阳量化", "mark": "oy", "logo_url": None, "customized": True},
        ),
        (
            {"PB_MONITOR_BRAND_LOGO": "https://cdn.example.com/logo.png"},
            {"name": "Passivbot Monitor", "mark": "PB", "logo_url": "https://cdn.example.com/logo.png", "customized": True},
        ),
        (
            {"PB_MONITOR_BRAND_LOGO": "javascript:alert(1)"},
            {"name": "Passivbot Monitor", "mark": "PB", "logo_url": None, "customized": False},
        ),
        (
            {"PB_MONITOR_BRAND_LOGO": "data:text/html,evil"},
            {"name": "Passivbot Monitor", "mark": "PB", "logo_url": None, "customized": False},
        ),
        (
            {"PB_MONITOR_BRAND_MARK": "TOOLONGMARK"},
            {"name": "Passivbot Monitor", "mark": "TOOL", "logo_url": None, "customized": True},
        ),
    ],
)
def test_resolve_branding_env_overrides(monkeypatch, env, expected):
    for key in ("PB_MONITOR_BRAND_NAME", "PB_MONITOR_BRAND_MARK", "PB_MONITOR_BRAND_LOGO"):
        monkeypatch.delenv(key, raising=False)
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    assert resolve_branding() == expected


@pytest.mark.asyncio
async def test_branding_endpoint_is_public_and_serves_custom_name(tmp_path, monkeypatch):
    monkeypatch.setenv("PB_MONITOR_USERNAME", "u")
    monkeypatch.setenv("PB_MONITOR_PASSWORD", "p")
    monkeypatch.setenv("PB_MONITOR_BRAND_NAME", "欧阳量化监控")
    assert "/branding" in monitor_auth._PUBLIC_PATHS
    app = create_monitor_relay_app(monitor_root=str(tmp_path / "monitor"))
    request = make_mocked_request("GET", "/branding", app=app)
    response = await branding_handler(request)
    assert response.status == 200
    payload = json.loads(response.text)
    assert payload["name"] == "欧阳量化监控"
    assert payload["customized"] is True
