"""Regression tests: live bot quote currency comes from api-keys user info.

The deployed live bot class is ``BinanceBot`` (``CCXTBot`` -> ``Passivbot``).
``CCXTBot.__init__`` resolves ``self.quote`` from the api-keys user entry after
``Passivbot.__init__``; these tests pin that contract for the USDT/USDC switch.

The embedded config mirrors the deployed pack39_multi7 live/logging sections
(validated in production) so the test needs no Rust strategy metadata.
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

CONFIG_JSON = r'''{"config_version": "v8.6.0", "live": {"user": "bn_testnet_01", "approved_coins": {"long": ["BTC", "ETH", "LTC", "BNB", "SOL", "XRP", "DOGE"], "short": ["BTC", "ETH", "LTC", "BNB", "SOL", "XRP", "DOGE"]}, "hedge_mode": true, "leverage": 10, "market_orders_allowed": false, "time_in_force": "good_till_cancelled", "minimum_coin_age_days": 0, "hsl_signal_mode": "coin", "custom_endpoints_path": "/data/configs/local/pack39_live_testnet/custom_endpoints.json", "fee_pct_fallback": 0.0002, "filter_by_min_effective_cost": true, "ignored_coins": {"long": [], "short": []}, "pnls_max_lookback_days": 30.0, "strategy_kind": "trailing_martingale", "auto_gs": true, "balance_hysteresis_snap_pct": 0.01, "balance_override": null, "candle_lock_timeout_seconds": 10, "defer_broad_candle_warmup": true, "enable_archive_candle_fetch": false, "enable_forager_ws_candles": true, "execution_delay_seconds": 2, "exchange_symbol_unavailable_cooldown_hours": 6.0, "fee_conversion_max_age_ms": 86400000, "fee_pct_sanity_abs_max": 0.001, "fills_confirmation_overlap_minutes": 60, "fills_recent_overlap_minutes": 10, "forager_score_hysteresis_pct": 0.02, "forager_ws_candle_rest_audit_minutes": 30, "force_cold_startup": false, "forced_mode_long": "", "forced_mode_short": "", "inactive_coin_candle_ttl_minutes": 10, "limit_order_create_max_market_dist_pct": 0.8, "margin_mode_preference": "cross", "market_order_near_touch_threshold": 0.001, "market_snapshot_ticker_strategy": "auto", "max_active_candle_tail_gap_minutes": 10, "max_concurrent_api_requests": null, "max_disk_candles_per_symbol_per_tf": 2000000, "max_forager_candle_refresh_seconds": 45, "max_forager_candle_staleness_minutes": null, "max_memory_candles_per_symbol": 200000, "max_n_cancellations_per_batch": 5, "max_n_creations_per_batch": 3, "max_n_restarts_per_day": 10, "max_ohlcv_fetches_per_minute": 30, "max_realized_loss_pct": 1, "max_warmup_minutes": 0, "order_match_tolerance_pct": 0.0002, "order_replacement_churn_gate_activation_count": 10, "order_replacement_churn_gate_market_dist_pct": 0.005, "order_replacement_churn_gate_stability_minutes": 2.0, "order_replacement_churn_gate_window_minutes": 10.0, "recv_window_ms": 5000, "startup_phase_budgets": {}, "warmup_concurrency": 0, "warmup_jitter_seconds": 30, "warmup_ratio": 0.3, "base_config_path": "/tmp/coins7_premigration.json", "coin_flags": {}}, "logging": {"backup_count": 5, "dir": "logs", "level": 1, "live_event_debug_profiles": [], "max_bytes_mb": 10.0, "memory_snapshot_interval_minutes": 30, "persist_to_file": true, "rotation": true, "volume_refresh_info_threshold_seconds": 30}}'''

CONFIG = json.loads(CONFIG_JSON)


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
        return BinanceBot(dict(CONFIG))

    return _build


def test_binance_bot_reads_quote_from_user_info(build_bot):
    bot = build_bot({"exchange": "binance", "quote": "USDC"})
    assert bot.quote == "USDC"


def test_binance_bot_quote_defaults_to_usdt_when_user_info_omits_quote(build_bot):
    bot = build_bot({"exchange": "binance"})
    assert bot.quote == "USDT"
