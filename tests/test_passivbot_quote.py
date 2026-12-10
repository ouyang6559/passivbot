"""Regression tests: live bot quote currency comes from api-keys user info.

The deployed live bot class is ``BinanceBot`` (``CCXTBot`` -> ``Passivbot``).
``CCXTBot.__init__`` resolves ``self.quote`` from the api-keys user entry after
``Passivbot.__init__``; these tests pin that contract for the USDT/USDC switch.

The embedded config is the v9 template with a live user override so the test
needs no Rust strategy metadata.
"""

import json
import sys
import types

import pytest

# Catch-all stub: passivbot.py binds many pbr.* callables at import time. Prefer
# the real extension when it is importable; otherwise fall back to a permissive
# stub sufficient for __init__ (no strategy metadata is needed by this test).
try:
    import passivbot_rust  # noqa: F401
except Exception:  # pragma: no cover - environments without the built extension
    _stub = types.ModuleType("passivbot_rust")
    _stub.__getattr__ = lambda name: (lambda *args, **kwargs: 0.0)
    sys.modules.setdefault("passivbot_rust", _stub)

from exchanges.binance import BinanceBot
import passivbot as passivbot_module
from config import prepare_config

from config.schema import get_expanded_config_prototype

CONFIG = get_expanded_config_prototype()
CONFIG["live"]["account"]["user"] = "bn_testnet_01"


@pytest.fixture
def build_bot(monkeypatch):
    """Build BinanceBot offline: no ccxt sessions, no broker code, no endpoints."""

    def _build(user_info):
        monkeypatch.setattr(
            passivbot_module, "load_user_info", lambda _user: user_info
        )
        monkeypatch.setattr(passivbot_module, "load_broker_code", lambda _e: "")
        monkeypatch.setattr(
            passivbot_module, "resolve_custom_endpoint_override", lambda _e: None
        )
        monkeypatch.setattr(BinanceBot, "create_ccxt_sessions", lambda self: None)
        return BinanceBot(prepare_config(dict(CONFIG), verbose=False))

    return _build


def test_binance_bot_reads_quote_from_user_info(build_bot):
    bot = build_bot({"exchange": "binance", "quote": "USDC"})
    assert bot.quote == "USDC"


def test_binance_bot_quote_defaults_to_usdt_when_user_info_omits_quote(build_bot):
    bot = build_bot({"exchange": "binance"})
    assert bot.quote == "USDT"
