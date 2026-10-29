"""Tests for the offline monitor PnL statistics module and its dashboard helper."""

import json
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import pytest

import monitor_pnl_stats
from monitor_pnl_stats import aggregate_events, build_account_pnl_stats

CURRENT_CONTRACT = "gross_pnl_quote_fee_best_effort_v2"

# 2026-03-31T20:00:00Z, 2026-04-01T12:00:00Z, 2026-04-06T08:00:00Z
TS_DAY1 = int(datetime(2026, 3, 31, 20, 0, tzinfo=timezone.utc).timestamp() * 1000)
TS_DAY2 = int(datetime(2026, 4, 1, 12, 0, tzinfo=timezone.utc).timestamp() * 1000)
TS_DAY3 = int(datetime(2026, 4, 6, 8, 0, tzinfo=timezone.utc).timestamp() * 1000)


def _event(
    timestamp,
    *,
    event_id="fill-1",
    symbol="BTC/USDT:USDT",
    side="buy",
    pnl=0.0,
    fee_paid=-0.1,
    pnl_status="complete",
    pnl_source="authoritative",
    position_side="long",
):
    return {
        "id": event_id,
        "source_ids": [event_id],
        "timestamp": timestamp,
        "datetime": "2026-04-01T00:00:00Z",
        "symbol": symbol,
        "side": side,
        "qty": 1.0,
        "price": 100.0,
        "pnl": pnl,
        "fee_paid": fee_paid,
        "pnl_contract": CURRENT_CONTRACT,
        "pnl_status": pnl_status,
        "pnl_source": pnl_source,
        "pb_order_type": "entry",
        "position_side": position_side,
        "client_order_id": "oid-1",
        "fees": None,
        "raw": [],
    }


class _FakeEvent:
    """Attribute-style stand-in matching the FillEvent read surface."""

    def __init__(self, payload):
        self.timestamp = payload["timestamp"]
        self.symbol = payload["symbol"]
        self.side = payload["side"]
        self.position_side = payload.get("position_side", "")
        self.pnl = payload["pnl"]
        self.fee_paid = payload["fee_paid"]
        self.qty = payload.get("qty", 0.0)
        self.price = payload.get("price", 0.0)
        self.c_mult = payload.get("c_mult", 1.0)
        self.pnl_status = payload.get("pnl_status", "complete")
        self.pnl_source = payload.get("pnl_source", "authoritative")


def _events(payloads):
    return [_FakeEvent(payload) for payload in payloads]


def _write_fill_cache(
    root: Path,
    exchange="bybit",
    user="user01",
    events=None,
    *,
    metadata=None,
    contract=CURRENT_CONTRACT,
):
    cache_dir = root / exchange / user
    cache_dir.mkdir(parents=True, exist_ok=True)
    by_day = {}
    for payload in events or []:
        day = datetime.fromtimestamp(
            payload["timestamp"] / 1000.0, tz=timezone.utc
        ).strftime("%Y-%m-%d")
        by_day.setdefault(day, []).append(payload)
    for day, payloads in by_day.items():
        (cache_dir / f"{day}.json").write_text(
            json.dumps(payloads), encoding="utf-8"
        )
    if metadata is None:
        metadata = {
            "last_refresh_ms": TS_DAY3 + 60_000,
            "oldest_event_ts": TS_DAY1,
            "newest_event_ts": TS_DAY3,
            "covered_start_ms": TS_DAY1,
            "known_gaps": [],
            "history_scope": "all",
            "pnl_contract": contract,
        }
    (cache_dir / "metadata.json").write_text(
        json.dumps(metadata), encoding="utf-8"
    )
    return cache_dir


def _base_events():
    return [
        _event(TS_DAY1, event_id="f1", pnl=100.0, fee_paid=-0.5),
        _event(
            TS_DAY2,
            event_id="f2",
            side="sell",
            pnl=-50.0,
            fee_paid=-0.4,
        ),
        _event(
            TS_DAY3,
            event_id="f3",
            symbol="ETH/USDT:USDT",
            pnl=30.0,
            fee_paid=-0.6,
        ),
    ]


def test_aggregate_daily_weekly_monthly_and_fee_split():
    stats = aggregate_events(_events(_base_events()), baseline_equity=1000.0)

    summary = stats["summary"]
    assert summary["gross_pnl"] == pytest.approx(80.0)
    assert summary["fee_paid"] == pytest.approx(-1.5)
    assert summary["net_pnl"] == pytest.approx(78.5)
    assert summary["volume"] == pytest.approx(300.0)
    assert summary["volume_by_quote"] == {"USDT": 300.0}
    assert summary["trades"] == 3
    assert summary["buys"] == 2
    assert summary["sells"] == 1
    assert summary["wins"] == 2
    assert summary["losses"] == 1
    assert summary["win_rate"] == pytest.approx(2 / 3)
    assert summary["first_event_ts"] == TS_DAY1
    assert summary["last_event_ts"] == TS_DAY3

    daily = stats["daily"]
    assert [row["period"] for row in daily] == [
        "2026-03-31",
        "2026-04-01",
        "2026-04-06",
    ]
    assert daily[0]["net"] == pytest.approx(99.5)
    assert daily[1]["net"] == pytest.approx(-50.4)
    assert daily[2]["net"] == pytest.approx(29.4)
    assert [row["volume"] for row in daily] == pytest.approx([100.0, 100.0, 100.0])
    assert daily[0]["volume_by_quote"] == {"USDT": 100.0}
    assert [row["cum_net"] for row in daily] == pytest.approx(
        [99.5, 49.1, 78.5]
    )
    assert daily[0]["return_rate"] == pytest.approx(99.5 / 1000.0)
    assert daily[2]["return_rate"] == pytest.approx(78.5 / 1000.0)

    weekly = stats["weekly"]
    assert [row["period"] for row in weekly] == ["2026-W14", "2026-W15"]
    assert weekly[0]["trades"] == 2
    assert weekly[0]["net"] == pytest.approx(49.1)
    assert weekly[0]["volume"] == pytest.approx(200.0)
    assert weekly[0]["volume_by_quote"] == {"USDT": 200.0}
    assert weekly[1]["cum_net"] == pytest.approx(78.5)

    monthly = stats["monthly"]
    assert [row["period"] for row in monthly] == ["2026-03", "2026-04"]
    assert monthly[0]["net"] == pytest.approx(99.5)
    assert monthly[1]["net"] == pytest.approx(-21.0)
    assert monthly[1]["cum_net"] == pytest.approx(78.5)


def test_symbol_ranking_and_win_rate():
    stats = aggregate_events(_events(_base_events()), baseline_equity=1000.0)

    assert stats["symbol_count"] == 2
    symbols = stats["symbols"]
    assert [row["symbol"] for row in symbols] == [
        "BTC/USDT:USDT",
        "ETH/USDT:USDT",
    ]
    btc = symbols[0]
    assert btc["net"] == pytest.approx(49.1)
    assert btc["volume"] == pytest.approx(200.0)
    assert btc["volume_by_quote"] == {"USDT": 200.0}
    assert btc["trades"] == 2
    assert btc["wins"] == 1
    assert btc["losses"] == 1
    assert btc["win_rate"] == pytest.approx(0.5)
    eth = symbols[1]
    assert eth["net"] == pytest.approx(29.4)
    assert eth["volume"] == pytest.approx(100.0)
    assert eth["volume_by_quote"] == {"USDT": 100.0}
    assert eth["win_rate"] == pytest.approx(1.0)


def test_period_symbol_long_short_contributions_use_period_net(monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setattr(
        monitor_pnl_stats,
        "_load_fill_events_module",
        lambda: SimpleNamespace(fill_event_net_pnl=lambda ev: ev.pnl + ev.fee_paid),
    )
    payloads = [
        _event(TS_DAY3, event_id="long", symbol="BTC/USDT", pnl=12.0, fee_paid=-1.0,
               position_side="long"),
        _event(TS_DAY3, event_id="short", symbol="BTC/USDT", pnl=-2.0, fee_paid=0.0,
               position_side="short"),
    ]
    stats = aggregate_events(_events(payloads), baseline_equity=1000.0)
    bucket = stats["daily"][-1]
    symbol = bucket["symbols"][0]
    assert bucket["net"] == pytest.approx(9.0)
    assert symbol["long_net"] == pytest.approx(11.0)
    assert symbol["short_net"] == pytest.approx(-2.0)
    assert symbol["long_net_ratio"] == pytest.approx(11.0 / 9.0)
    assert symbol["short_net_ratio"] == pytest.approx(-2.0 / 9.0)
    assert symbol["long_gross"] == pytest.approx(12.0)
    assert symbol["short_gross"] == pytest.approx(-2.0)
    assert symbol["long_fee"] == pytest.approx(-1.0)
    assert symbol["short_fee"] == pytest.approx(0.0)
    assert symbol["long_fee_ratio"] == pytest.approx(1.0)
    assert symbol["short_fee_ratio"] == pytest.approx(0.0)


def test_period_side_profit_loss_split_by_net_sign(monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setattr(
        monitor_pnl_stats,
        "_load_fill_events_module",
        lambda: SimpleNamespace(fill_event_net_pnl=lambda ev: ev.pnl + ev.fee_paid),
    )
    payloads = [
        _event(TS_DAY3, event_id="long-win", pnl=12.0, fee_paid=-1.0,
               position_side="long"),
        _event(TS_DAY3, event_id="long-loss", pnl=-5.0, fee_paid=-0.5,
               position_side="long"),
        _event(TS_DAY3, event_id="short-win", pnl=3.0, fee_paid=-0.2,
               position_side="short"),
        _event(TS_DAY3, event_id="short-loss", pnl=-4.0, fee_paid=-0.1,
               position_side="short"),
        _event(TS_DAY3, event_id="unknown", pnl=7.0, fee_paid=0.0,
               position_side=""),
        _event(TS_DAY3, event_id="flat", pnl=0.0, fee_paid=0.0,
               position_side="long"),
    ]
    stats = aggregate_events(_events(payloads), baseline_equity=1000.0)

    bucket = stats["daily"][-1]
    assert bucket["long_profit"] == pytest.approx(11.0)
    assert bucket["long_loss"] == pytest.approx(-5.5)
    assert bucket["short_profit"] == pytest.approx(2.8)
    assert bucket["short_loss"] == pytest.approx(-4.1)
    # Unknown and zero-net fills never enter a side split.
    assert bucket["long_profit"] + bucket["long_loss"] + bucket["short_profit"] + bucket["short_loss"] == pytest.approx(4.2)
    assert bucket["net"] == pytest.approx(11.2)
    assert bucket["symbols"][0]["long_net"] == pytest.approx(5.5)

    trailing = stats["trailing_60d"]
    assert trailing["long_profit"] == pytest.approx(11.0)
    assert trailing["long_loss"] == pytest.approx(-5.5)
    assert trailing["short_profit"] == pytest.approx(2.8)
    assert trailing["short_loss"] == pytest.approx(-4.1)


def test_pending_and_synthetic_rows_are_visible_but_excluded_from_totals(monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setattr(
        monitor_pnl_stats,
        "_load_fill_events_module",
        lambda: SimpleNamespace(fill_event_net_pnl=lambda ev: ev.pnl + ev.fee_paid),
    )
    payloads = _base_events() + [
        _event(
            TS_DAY2,
            event_id="pending-1",
            pnl=1000.0,
            fee_paid=-1.0,
            pnl_status="pending",
            pnl_source="pending",
        ),
        _event(
            TS_DAY2,
            event_id="synthetic-1",
            pnl=500.0,
            fee_paid=0.0,
            pnl_source="synthetic_fill_reconstruction_degraded",
        ),
        _event(
            TS_DAY2,
            event_id="weird-1",
            pnl=250.0,
            fee_paid=0.0,
            pnl_source="mystery_source",
        ),
    ]
    stats = aggregate_events(_events(payloads), baseline_equity=1000.0)

    summary = stats["summary"]
    assert summary["net_pnl"] == pytest.approx(78.5)
    assert summary["trades"] == 3
    assert summary["pending_pnl_count"] == 1
    assert summary["pending_pnl_sum"] == pytest.approx(999.0)
    assert summary["synthetic_pnl_count"] == 1
    assert summary["synthetic_pnl_sum"] == pytest.approx(500.0)
    assert summary["unrecognized_pnl_count"] == 1
    assert summary["unrecognized_pnl_sum"] == pytest.approx(250.0)
    assert [row["trades"] for row in stats["daily"]] == [1, 1, 1]
    assert stats["daily"][1]["pending_pnl_count"] == 1
    assert stats["trailing_60d"]["pending_pnl_count"] == 1
    assert stats["trailing_60d"]["synthetic_pnl_count"] == 1
    assert stats["trailing_60d"]["unrecognized_pnl_count"] == 1


def test_volume_sums_absolute_quote_notional_for_authoritative_rows_only():
    buy = _event(TS_DAY3, event_id="buy", pnl=0.0, fee_paid=0.0)
    buy["qty"] = -2.0
    buy["price"] = 50.0
    pending = _event(
        TS_DAY3,
        event_id="pending",
        pnl=0.0,
        fee_paid=0.0,
        pnl_status="pending",
        pnl_source="pending",
    )
    pending["qty"] = 1000.0
    pending["price"] = 10.0

    stats = aggregate_events(_events([buy, pending]), baseline_equity=1000.0)

    assert stats["summary"]["volume"] == pytest.approx(100.0)
    assert stats["daily"][-1]["volume"] == pytest.approx(100.0)
    assert stats["trailing_60d"]["volume"] == pytest.approx(100.0)
    assert stats["symbols"][0]["volume"] == pytest.approx(100.0)


def test_volume_breakdown_by_quote_currency():
    usdt = _event(TS_DAY3, event_id="usdt", symbol="BTC/USDT:USDT", pnl=1.0, fee_paid=0.0)
    usdt["qty"] = 2.0
    usdt["price"] = 100.0
    usdc = _event(TS_DAY3, event_id="usdc", symbol="ETH/USDC:USDC", pnl=1.0, fee_paid=0.0)
    usdc["qty"] = 3.0
    usdc["price"] = 10.0

    stats = aggregate_events(_events([usdt, usdc]), baseline_equity=1000.0)

    assert stats["summary"]["volume"] == pytest.approx(230.0)
    assert stats["summary"]["volume_by_quote"] == {"USDT": 200.0, "USDC": 30.0}
    assert stats["daily"][-1]["volume_by_quote"] == {"USDT": 200.0, "USDC": 30.0}
    assert stats["trailing_60d"]["volume_by_quote"] == {"USDT": 200.0, "USDC": 30.0}
    breakdown = {row["symbol"]: row["volume_by_quote"] for row in stats["symbols"]}
    assert breakdown == {
        "BTC/USDT:USDT": {"USDT": 200.0},
        "ETH/USDC:USDC": {"USDC": 30.0},
    }


def test_volume_scales_with_contract_multiplier():
    event = _event(TS_DAY3, symbol="1000PEPE/USDT:USDT", pnl=1.0, fee_paid=0.0)
    event["qty"] = 100.0
    event["price"] = 0.001
    event["c_mult"] = 1000.0

    stats = aggregate_events(_events([event]), baseline_equity=1000.0)

    assert stats["summary"]["volume"] == pytest.approx(100.0)
    assert stats["daily"][-1]["volume"] == pytest.approx(100.0)
    assert stats["trailing_60d"]["volume"] == pytest.approx(100.0)


def test_return_rate_unavailable_without_baseline():
    stats = aggregate_events(_events(_base_events()), baseline_equity=None)
    assert stats["daily"]
    assert all(row["return_rate"] is None for row in stats["daily"])
    assert stats["weekly"][0]["return_rate"] is None


def test_pnl_timezone_buckets_periods_in_local_time(monkeypatch):
    # 2026-03-18T23:30Z is 2026-03-19 07:30 in Asia/Shanghai.
    ts = int(datetime(2026, 3, 18, 23, 30, tzinfo=timezone.utc).timestamp() * 1000)
    monkeypatch.setenv("PB_PNL_TIMEZONE", "Asia/Shanghai")
    monitor_pnl_stats._period_timezone.cache_clear()
    try:
        stats = aggregate_events(
            _events([_event(ts, event_id="tz-1")]), baseline_equity=1000.0
        )
        assert stats["daily"][0]["period"] == "2026-03-19"
        assert stats["monthly"][0]["period"] == "2026-03"
    finally:
        monitor_pnl_stats._period_timezone.cache_clear()


def test_invalid_pnl_timezone_falls_back_to_utc(monkeypatch):
    ts = int(datetime(2026, 3, 18, 23, 30, tzinfo=timezone.utc).timestamp() * 1000)
    monkeypatch.setenv("PB_PNL_TIMEZONE", "Not/AZone")
    monitor_pnl_stats._period_timezone.cache_clear()
    try:
        stats = aggregate_events(
            _events([_event(ts, event_id="tz-2")]), baseline_equity=1000.0
        )
        assert stats["daily"][0]["period"] == "2026-03-18"
    finally:
        monitor_pnl_stats._period_timezone.cache_clear()


@pytest.mark.parametrize(
    "baseline", [0.0, -1000.0, float("nan"), float("inf"), float("-inf")]
)
def test_unusable_baseline_yields_null_return_rate(baseline):
    stats = aggregate_events(_events(_base_events()), baseline_equity=baseline)
    assert all(row["return_rate"] is None for row in stats["daily"])
    assert all(row["return_rate"] is None for row in stats["weekly"])
    assert all(row["return_rate"] is None for row in stats["monthly"])
    for key in ("trailing_60d", "trailing_90d", "trailing_180d", "trailing_365d"):
        assert stats[key]["return_rate"] is None


def test_build_stats_normalizes_unusable_baseline(tmp_path):
    fill_root = tmp_path / "fill_cache"
    _write_fill_cache(fill_root, events=_base_events())

    stats = build_account_pnl_stats(
        fill_cache_root=fill_root,
        exchange="bybit",
        user="user01",
        baseline_equity=float("nan"),
    )

    assert stats["available"] is True
    assert stats["baseline_equity"] is None
    assert stats["baseline_source"] is None
    assert all(row["return_rate"] is None for row in stats["daily"])


def test_empty_event_set_is_zero_not_missing():
    stats = aggregate_events([], baseline_equity=None)
    summary = stats["summary"]
    assert summary["net_pnl"] == 0.0
    assert summary["trades"] == 0
    assert summary["win_rate"] is None
    assert summary["first_event_ts"] is None
    assert stats["daily"] == []
    assert stats["symbols"] == []
    # Trailing windows keep a stable zero shape even with no events.
    for key in ("trailing_60d", "trailing_90d", "trailing_180d", "trailing_365d"):
        bucket = stats[key]
        assert bucket["net"] == 0.0
        assert bucket["trades"] == 0
        assert bucket["symbols"] == []
        assert bucket["net_ratio"] is None


def test_trailing_windows_and_period_net_ratio():
    stats = aggregate_events(_events(_base_events()), baseline_equity=1000.0)
    total_net = stats["summary"]["net_pnl"]
    assert total_net == pytest.approx(78.5)

    # All base events fit inside 60 days, so every trailing window equals the
    # all-time authoritative total.
    for key in ("trailing_60d", "trailing_90d", "trailing_180d", "trailing_365d"):
        bucket = stats[key]
        assert bucket["net"] == pytest.approx(total_net)
        assert bucket["volume"] == pytest.approx(300.0)
        assert bucket["volume_by_quote"] == {"USDT": 300.0}
        assert bucket["trades"] == 3
        assert bucket["return_rate"] == pytest.approx(total_net / 1000.0)
        assert bucket["net_ratio"] == pytest.approx(1.0)

    # Daily rows carry a net_ratio relative to the all-time total net.
    assert stats["daily"][0]["net_ratio"] == pytest.approx(99.5 / 78.5)

    # Per-symbol fee ratios within the 60d window sum to 1.
    syms = stats["trailing_60d"]["symbols"]
    assert [s["symbol"] for s in syms] == ["BTC/USDT:USDT", "ETH/USDT:USDT"]
    assert sum(s["fee_ratio"] for s in syms) == pytest.approx(1.0)
    btc = syms[0]
    assert btc["fee_ratio"] == pytest.approx(0.9 / 1.5)
    assert btc["net_ratio"] == pytest.approx(49.1 / 78.5)


def test_trailing_window_excludes_old_events():
    # f1 is 120 days before f2/f3; it must be excluded from the 60d and 90d
    # windows but included in 180d and 365d.
    day = 86_400_000
    payloads = [
        _event(TS_DAY1, event_id="old", pnl=100.0, fee_paid=-0.5),
        _event(TS_DAY1 + 120 * day, event_id="recent1", pnl=30.0, fee_paid=-0.3),
        _event(TS_DAY1 + 121 * day, event_id="recent2", pnl=10.0, fee_paid=-0.2),
    ]
    stats = aggregate_events(_events(payloads), baseline_equity=None)

    assert stats["trailing_60d"]["trades"] == 2
    assert stats["trailing_60d"]["net"] == pytest.approx(39.5)
    assert stats["trailing_90d"]["trades"] == 2
    assert stats["trailing_180d"]["trades"] == 3
    assert stats["trailing_365d"]["trades"] == 3
    # The old event is present in the 180d window's symbol breakdown.
    assert stats["trailing_60d"]["symbols"][0]["symbol"] == "BTC/USDT:USDT"
    assert stats["trailing_60d"]["symbols"][0]["trades"] == 2


def test_build_stats_reads_disk_fixture(tmp_path):
    fill_root = tmp_path / "fill_cache"
    _write_fill_cache(fill_root, events=_base_events())

    stats = build_account_pnl_stats(
        fill_cache_root=fill_root,
        exchange="bybit",
        user="user01",
        baseline_equity=1000.0,
    )

    assert stats["available"] is True
    assert stats["events_loaded"] == 3
    assert stats["baseline_equity"] == 1000.0
    assert stats["baseline_source"] == "monitor_snapshot"
    assert stats["summary"]["net_pnl"] == pytest.approx(78.5)
    assert stats["coverage"]["history_scope"] == "all"
    assert stats["coverage"]["covered_start_ms"] == TS_DAY1
    assert stats["coverage"]["total_gaps"] == 0
    assert len(stats["daily"]) == 3


def test_missing_cache_dir_is_explicitly_unavailable_and_creates_nothing(
    tmp_path,
):
    fill_root = tmp_path / "fill_cache"
    stats = build_account_pnl_stats(
        fill_cache_root=fill_root,
        exchange="bybit",
        user="user01",
    )
    assert stats["available"] is False
    assert stats["unavailable_reason"] == "no_fill_cache"
    assert "summary" not in stats
    assert not (fill_root / "bybit").exists()


def test_legacy_contract_cache_is_unavailable(tmp_path):
    fill_root = tmp_path / "fill_cache"
    legacy_contract = "gross_pnl_signed_fee_paid_v1"
    event = _event(TS_DAY1, pnl=10.0, fee_paid=-0.1)
    event["pnl_contract"] = legacy_contract
    _write_fill_cache(
        fill_root,
        events=[event],
        contract=legacy_contract,
    )

    stats = build_account_pnl_stats(
        fill_cache_root=fill_root,
        exchange="bybit",
        user="user01",
    )
    assert stats["available"] is False
    assert stats["unavailable_reason"] == "fill_cache_contract"
    assert stats["error_type"] == "FillEventCacheContractError"
    assert "summary" not in stats


def test_valid_empty_cache_reports_zero_stats(tmp_path):
    fill_root = tmp_path / "fill_cache"
    _write_fill_cache(fill_root, events=[])

    stats = build_account_pnl_stats(
        fill_cache_root=fill_root,
        exchange="bybit",
        user="user01",
    )
    assert stats["available"] is True
    assert stats["events_loaded"] == 0
    assert stats["summary"]["trades"] == 0
    assert stats["daily"] == []
    assert stats["coverage"]["history_scope"] == "all"


def test_aggregation_fails_visibly_when_reader_is_missing(
    tmp_path, monkeypatch
):
    fill_root = tmp_path / "fill_cache"
    _write_fill_cache(fill_root, events=_base_events())

    def _raise():
        raise ImportError("no fill reader")

    monkeypatch.setattr(
        monitor_pnl_stats, "_load_fill_events_module", _raise
    )
    stats = build_account_pnl_stats(
        fill_cache_root=fill_root,
        exchange="bybit",
        user="user01",
    )
    assert stats["available"] is False
    assert stats["unavailable_reason"] == "fill_reader_unavailable"
    assert stats["error_type"] == "ImportError"


def test_dashboard_pnl_curve_helper_renders_in_node():
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node is required for the dashboard function smoke")
    source = (
        Path(__file__).resolve().parents[1]
        / "src/monitor_dashboard_static/dashboard.js"
    ).read_text()
    start = source.index("  function buildPnlCurveSvg(")
    end = source.index("\n  function ", start)
    function = source[start:end]
    script = function + """
const assert = require('node:assert/strict');
const isMissing = (value) => value === null || value === undefined || (typeof value === 'number' && !isFinite(value));
const escapeHtml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const formatNumber = (value, digits) => Number(value).toFixed(digits === undefined ? 2 : digits);
const t = (key) => ({'pnl.cumulative': 'Cumulative', 'common.noData': 'No data available'}[key] || key);
const svg = buildPnlCurveSvg([
  {label: '2026-03-31', value: 99.5},
  {label: '2026-04-01', value: 49.1},
  {label: '2026-04-06', value: 78.5},
]);
assert.match(svg, /<polyline/);
assert.match(svg, /var\\(--ok\\)/);
assert.match(svg, /2026-03-31/);
assert.match(svg, />99\\.50<.*>-?78\\.50</s);
assert.ok(!svg.includes('NaN'));
const negative = buildPnlCurveSvg([
  {label: 'a', value: 10},
  {label: 'b', value: -5},
]);
assert.match(negative, /var\\(--bad\\)/);
assert.match(negative, /<line [^>]*class="curve-zero"/);
assert.match(negative, />10\\.00<.*>-5\\.00</s);
assert.ok(buildPnlCurveSvg([{label: 'x', value: 1}]).includes('1.00'));
assert.match(buildPnlCurveSvg([]), /No data available/);
assert.match(buildPnlCurveSvg([{label: 'x', value: null}]), /No data available/);
"""
    subprocess.run([node, "-e", script], check=True, capture_output=True, text=True)


def test_build_fills_orders_newest_first_and_applies_limit(tmp_path):
    from monitor_pnl_stats import build_account_fills

    fill_root = tmp_path / "fill_cache"
    _write_fill_cache(
        fill_root,
        events=[
            _event(TS_DAY1, event_id="f1", pnl=10.0, fee_paid=-0.1),
            _event(TS_DAY2, event_id="f2", pnl=-250.0, fee_paid=-0.5),
            _event(TS_DAY3, event_id="f3", pnl=400.0, fee_paid=-0.4),
        ],
    )

    payload = build_account_fills(
        fill_cache_root=fill_root, exchange="bybit", user="user01", limit=2
    )

    assert payload["available"] is True
    assert payload["limit"] == 2
    assert payload["events_loaded"] == 3
    assert [row["ts_ms"] for row in payload["fills"]] == [TS_DAY3, TS_DAY2]
    newest = payload["fills"][0]
    assert newest["net"] == pytest.approx(399.6)
    assert newest["pnl_class"] == "authoritative"
    assert newest["order_type"] == "entry"
    assert newest["side"] == "buy"
    assert newest["position_side"] == "long"


def test_build_fills_symbol_filter_and_pending_flag(tmp_path):
    from monitor_pnl_stats import build_account_fills

    fill_root = tmp_path / "fill_cache"
    _write_fill_cache(
        fill_root,
        events=[
            _event(TS_DAY1, event_id="f1", symbol="BTC/USDT:USDT", pnl=5.0),
            _event(TS_DAY2, event_id="f2", symbol="ETH/USDT:USDT", pnl=-5.0),
            _event(
                TS_DAY3,
                event_id="f3",
                symbol="ETH/USDT:USDT",
                pnl=1.0,
                pnl_status="pending",
                pnl_source="pending",
            ),
        ],
    )

    payload = build_account_fills(
        fill_cache_root=fill_root,
        exchange="bybit",
        user="user01",
        limit=10,
        symbol="ETH/USDT:USDT",
    )
    assert [row["symbol"] for row in payload["fills"]] == ["ETH/USDT:USDT"] * 2
    classes = {row["ts_ms"]: row["pnl_class"] for row in payload["fills"]}
    assert classes[TS_DAY2] == "authoritative"
    assert classes[TS_DAY3] == "pending"


def test_build_fills_missing_cache_is_unavailable_without_creating_it(tmp_path):
    from monitor_pnl_stats import build_account_fills

    fill_root = tmp_path / "fill_cache"
    payload = build_account_fills(
        fill_cache_root=fill_root, exchange="bybit", user="nobody"
    )
    assert payload["available"] is False
    assert payload["unavailable_reason"] == "no_fill_cache"
    assert not (fill_root / "bybit" / "nobody").exists()
