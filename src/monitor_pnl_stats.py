"""Offline PnL statistics over the local fill-event cache.

Computes read-only, no-network realized-PnL aggregates for the monitor
dashboard's PnL statistics panel. The relay serves them through
``GET /pnl_stats``; see ``docs/monitor.md`` and
``docs/ai/features/monitor_relay.md``.

Totals count authoritative realized PnL only, following the fill-events
contract: pending and synthetic rows are surfaced as counts/sums but never
enter ``summary`` or period totals. Every load failure is reported as an
explicit ``available: false`` entry with a bounded reason code; no neutral
statistics are invented.
"""

from __future__ import annotations

import logging
import math
import os
from datetime import datetime, timezone, tzinfo
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional
from zoneinfo import ZoneInfo

logger = logging.getLogger(__name__)

AUTHORITATIVE_PNL_SOURCES = frozenset(
    ("authoritative", "authoritative_cycle_reconciled")
)
PENDING_PNL_SOURCES = frozenset(("pending",))
SYNTHETIC_PNL_SOURCE_PREFIX = "synthetic_"

# Hard bound on returned per-symbol rows; ``symbol_count`` keeps the full total.
MAX_SYMBOL_ROWS = 200

# Hard bound on returned individual fill rows for the dashboard fills panel.
MAX_FILL_ROWS = 500

# Trailing lookback windows (key, days, label) aggregated from the newest event.
TRAILING_WINDOWS = (
    ("trailing_60d", 60, "60d"),
    ("trailing_90d", 90, "90d"),
    ("trailing_180d", 180, "180d"),
    ("trailing_365d", 365, "1y"),
)
_MS_PER_DAY = 86_400_000


def _load_fill_events_module():
    """Import fill_events_manager lazily so the relay starts without it."""
    import importlib

    return importlib.import_module("fill_events_manager")


def _event_class(ev: Any) -> str:
    source = str(getattr(ev, "pnl_source", "") or "").lower()
    status = str(getattr(ev, "pnl_status", "") or "complete").lower()
    if status == "pending" or source in PENDING_PNL_SOURCES:
        return "pending"
    if source.startswith(SYNTHETIC_PNL_SOURCE_PREFIX):
        return "synthetic"
    if source in AUTHORITATIVE_PNL_SOURCES and status == "complete":
        return "authoritative"
    return "unrecognized"


@lru_cache(maxsize=1)
def _period_timezone() -> tzinfo:
    """Timezone used to split daily, weekly and monthly PnL buckets.

    Defaults to UTC. Set ``PB_PNL_TIMEZONE`` to an IANA name (for example
    ``Asia/Shanghai``) to bucket periods in a local timezone instead.
    """
    name = os.getenv("PB_PNL_TIMEZONE", "").strip()
    if not name:
        return timezone.utc
    try:
        return ZoneInfo(name)
    except Exception:
        logger.warning("invalid PB_PNL_TIMEZONE=%r; falling back to UTC", name)
        return timezone.utc


def _day_key(ts_ms: int) -> str:
    return datetime.fromtimestamp(ts_ms / 1000.0, tz=_period_timezone()).strftime(
        "%Y-%m-%d"
    )


def _iso_week_key(ts_ms: int) -> str:
    iso = datetime.fromtimestamp(
        ts_ms / 1000.0, tz=_period_timezone()
    ).isocalendar()
    return f"{iso.year}-W{int(iso.week):02d}"


def _month_key(ts_ms: int) -> str:
    return datetime.fromtimestamp(ts_ms / 1000.0, tz=_period_timezone()).strftime(
        "%Y-%m"
    )


def _valid_baseline_equity(value: Any) -> Optional[float]:
    """Return the value only when it is a usable return-rate denominator.

    Zero, negative and non-finite equity cannot serve as a baseline; treating
    them as unavailable keeps ``return_rate`` ``null`` instead of emitting a
    sign-flipped or non-JSON value.
    """
    try:
        baseline = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(baseline) or baseline <= 0.0:
        return None
    return baseline


def _empty_symbol_bucket(symbol: str) -> Dict[str, Any]:
    return {
        "symbol": symbol,
        "gross": 0.0,
        "fee": 0.0,
        "net": 0.0,
        "volume": 0.0,
        "volume_by_quote": {},
        "trades": 0,
        "wins": 0,
        "losses": 0,
        "long_net": 0.0,
        "short_net": 0.0,
        "long_gross": 0.0,
        "short_gross": 0.0,
        "long_fee": 0.0,
        "short_fee": 0.0,
        "long_trades": 0,
        "short_trades": 0,
    }


def _empty_bucket(period: str) -> Dict[str, Any]:
    return {
        "period": period,
        "gross": 0.0,
        "fee": 0.0,
        "net": 0.0,
        "volume": 0.0,
        "volume_by_quote": {},
        "trades": 0,
        "wins": 0,
        "losses": 0,
        "pending_pnl_count": 0,
        "synthetic_pnl_count": 0,
        "unrecognized_pnl_count": 0,
        # Side-attributed net PnL split by the sign of each fill's net PnL.
        # These are sign-split fill sums, not order-type stop-loss detection.
        "long_profit": 0.0,
        "short_profit": 0.0,
        "long_loss": 0.0,
        "short_loss": 0.0,
        "symbols": {},
    }


def _quote_currency_from_symbol(symbol: str) -> str:
    """Extract the quote currency from a symbol like ``BTC/USDT:USDT``."""
    text = str(symbol or "")
    if "/" not in text:
        return ""
    quote = text.split("/", 1)[1].split(":", 1)[0].strip().upper()
    return quote


def _quote_notional(ev: Any) -> float:
    """Quote-denominated fill notional: ``abs(qty * price * c_mult)``.

    ``qty`` is a signed contract quantity, so the absolute product keeps volume
    additive and positive. ``c_mult`` converts contracts to base-asset units and
    matches the fill-events notional fallback; invalid or non-finite inputs
    contribute zero.
    """
    try:
        qty = float(getattr(ev, "qty", 0.0) or 0.0)
        price = float(getattr(ev, "price", 0.0) or 0.0)
        c_mult = float(getattr(ev, "c_mult", 1.0) or 1.0)
    except (TypeError, ValueError):
        return 0.0
    if c_mult <= 0.0:
        return 0.0
    volume = abs(qty * price * c_mult)
    return volume if math.isfinite(volume) else 0.0


def _accumulate_quote_volume(
    bucket: Dict[str, Any], *, quote: str, volume: float
) -> None:
    if not quote or not volume:
        return
    by_quote = bucket.setdefault("volume_by_quote", {})
    by_quote[quote] = float(by_quote.get(quote, 0.0) + volume)


def _accumulate_side_split(
    bucket: Dict[str, Any], *, net: float, position_side: str
) -> None:
    """Split one fill's net PnL into long/short profit or loss sums."""
    if position_side not in ("long", "short"):
        return
    if net > 0.0:
        key = position_side + "_profit"
    elif net < 0.0:
        key = position_side + "_loss"
    else:
        return
    bucket[key] = float(bucket[key] + net)


def _accumulate_symbol(
    bucket: Dict[str, Any],
    *,
    symbol: str,
    gross: float,
    fee: float,
    net: float,
    volume: float,
    quote: str,
    side: str,
    position_side: str,
) -> None:
    sb = bucket["symbols"].setdefault(symbol, _empty_symbol_bucket(symbol))
    sb["gross"] = float(sb["gross"] + gross)
    sb["fee"] = float(sb["fee"] + fee)
    sb["net"] = float(sb["net"] + net)
    sb["volume"] = float(sb["volume"] + volume)
    _accumulate_quote_volume(sb, quote=quote, volume=volume)
    sb["trades"] += 1
    if net > 0.0:
        sb["wins"] += 1
    elif net < 0.0:
        sb["losses"] += 1
    if position_side == "long":
        sb["long_net"] = float(sb["long_net"] + net)
        sb["long_gross"] = float(sb["long_gross"] + gross)
        sb["long_fee"] = float(sb["long_fee"] + fee)
        sb["long_trades"] += 1
    elif position_side == "short":
        sb["short_net"] = float(sb["short_net"] + net)
        sb["short_gross"] = float(sb["short_gross"] + gross)
        sb["short_fee"] = float(sb["short_fee"] + fee)
        sb["short_trades"] += 1


def _finalize_symbol_rows(
    symbols: Dict[str, Dict[str, Any]],
    *,
    period_net: float,
    period_fee: float,
) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for sb in symbols.values():
        decided = sb["wins"] + sb["losses"]
        sb["win_rate"] = sb["wins"] / decided if decided else None
        # Net contribution of this symbol relative to the period's total net.
        sb["net_ratio"] = sb["net"] / period_net if period_net else None
        sb["long_net_ratio"] = sb["long_net"] / period_net if period_net else None
        sb["short_net_ratio"] = sb["short_net"] / period_net if period_net else None
        sb["long_fee_ratio"] = abs(sb["long_fee"]) / abs(period_fee) if period_fee else None
        sb["short_fee_ratio"] = abs(sb["short_fee"]) / abs(period_fee) if period_fee else None
        # Fee share consumed by this symbol within the period.
        sb["fee_ratio"] = abs(sb["fee"]) / abs(period_fee) if period_fee else None
        rows.append(sb)
    rows.sort(key=lambda row: row["net"], reverse=True)
    return rows[:MAX_SYMBOL_ROWS]


def _finalize_periods(
    buckets: Dict[str, Dict[str, Any]],
    *,
    baseline_equity: Optional[float],
    total_net: float,
) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    cum_net = 0.0
    for period in sorted(buckets):
        bucket = dict(buckets[period])
        cum_net = float(cum_net + bucket["net"])
        bucket["cum_net"] = cum_net
        bucket["net_ratio"] = bucket["net"] / total_net if total_net else None
        if baseline_equity is not None and baseline_equity != 0.0:
            bucket["return_rate"] = cum_net / baseline_equity
        else:
            bucket["return_rate"] = None
        bucket["symbols"] = _finalize_symbol_rows(
            bucket["symbols"],
            period_net=bucket["net"],
            period_fee=bucket["fee"],
        )
        rows.append(bucket)
    return rows


def _finalize_trailing_bucket(
    bucket: Dict[str, Any],
    *,
    baseline_equity: Optional[float],
    total_net: float,
) -> Dict[str, Any]:
    bucket = dict(bucket)
    bucket["cum_net"] = bucket["net"]
    bucket["net_ratio"] = bucket["net"] / total_net if total_net else None
    if baseline_equity is not None and baseline_equity != 0.0:
        bucket["return_rate"] = bucket["net"] / baseline_equity
    else:
        bucket["return_rate"] = None
    bucket["symbols"] = _finalize_symbol_rows(
        bucket["symbols"],
        period_net=bucket["net"],
        period_fee=bucket["fee"],
    )
    return bucket


def aggregate_events(
    events: Iterable[Any],
    *,
    baseline_equity: Optional[float] = None,
) -> Dict[str, Any]:
    """Aggregate fill events into period buckets, symbol stats and a summary.

    Pure over already-loaded events; ``baseline_equity`` is the latest
    monitor equity and serves as the return-rate denominator, so
    ``return_rate`` is cumulative net PnL divided by current equity, not a
    return on initial capital. Deposits or withdrawals inside the coverage
    window distort the rate. When it is unavailable, ``return_rate`` stays
    ``null``.
    """
    baseline_equity = _valid_baseline_equity(baseline_equity)
    fem = _load_fill_events_module()
    net_of = fem.fill_event_net_pnl

    # Materialize once so we can derive trailing-window cutoffs from the
    # newest event timestamp before aggregating.
    event_list = list(events)

    daily: Dict[str, Dict[str, Any]] = {}
    weekly: Dict[str, Dict[str, Any]] = {}
    monthly: Dict[str, Dict[str, Any]] = {}
    symbols: Dict[str, Dict[str, Any]] = {}

    gross_total = 0.0
    fee_total = 0.0
    net_total = 0.0
    volume_total = 0.0
    volume_by_quote_total: Dict[str, float] = {}
    trades = 0
    buys = 0
    sells = 0
    wins = 0
    losses = 0
    first_ts: Optional[int] = None
    last_ts: Optional[int] = None

    pending_count = 0
    pending_sum = 0.0
    synthetic_count = 0
    synthetic_sum = 0.0
    unrecognized_count = 0
    unrecognized_sum = 0.0

    for ev in event_list:
        ts = int(getattr(ev, "timestamp", 0) or 0)
        first_ts = ts if first_ts is None else min(first_ts, ts)
        last_ts = ts if last_ts is None else max(last_ts, ts)

    # Trailing windows are anchored to the newest event (not wall clock).
    # Always create the buckets so the payload shape is stable even with no
    # authoritative events.
    trailing: Dict[str, Dict[str, Any]] = {}
    for key, days, label in TRAILING_WINDOWS:
        trailing[key] = _empty_bucket(label)

    for ev in event_list:
        ts = int(getattr(ev, "timestamp", 0) or 0)
        net = float(net_of(ev))
        kind = _event_class(ev)
        if kind != "authoritative":
            if kind == "pending":
                pending_count += 1
                pending_sum = float(pending_sum + net)
            elif kind == "synthetic":
                synthetic_count += 1
                synthetic_sum = float(synthetic_sum + net)
            else:
                unrecognized_count += 1
                unrecognized_sum = float(unrecognized_sum + net)
            for buckets, key in (
                (daily, _day_key(ts)),
                (weekly, _iso_week_key(ts)),
                (monthly, _month_key(ts)),
            ):
                buckets.setdefault(key, _empty_bucket(key))[kind + "_pnl_count"] += 1
            if last_ts is not None:
                for key, days, _label in TRAILING_WINDOWS:
                    if ts >= last_ts - days * _MS_PER_DAY:
                        field = kind + "_pnl_count"
                        trailing[key][field] += 1
            continue

        gross = float(getattr(ev, "pnl", 0.0) or 0.0)
        fee = float(getattr(ev, "fee_paid", 0.0) or 0.0)
        volume = _quote_notional(ev)
        symbol = str(getattr(ev, "symbol", "") or "")
        quote = _quote_currency_from_symbol(symbol)
        side = str(getattr(ev, "side", "") or "").lower()
        position_side = str(getattr(ev, "position_side", "") or "").lower()

        gross_total = float(gross_total + gross)
        fee_total = float(fee_total + fee)
        net_total = float(net_total + net)
        volume_total = float(volume_total + volume)
        if quote and volume:
            volume_by_quote_total[quote] = float(
                volume_by_quote_total.get(quote, 0.0) + volume
            )
        trades += 1
        if side == "buy":
            buys += 1
        elif side == "sell":
            sells += 1
        if net > 0.0:
            wins += 1
        elif net < 0.0:
            losses += 1

        for buckets, key in (
            (daily, _day_key(ts)),
            (weekly, _iso_week_key(ts)),
            (monthly, _month_key(ts)),
        ):
            bucket = buckets.setdefault(key, _empty_bucket(key))
            bucket["gross"] = float(bucket["gross"] + gross)
            bucket["fee"] = float(bucket["fee"] + fee)
            bucket["net"] = float(bucket["net"] + net)
            bucket["volume"] = float(bucket["volume"] + volume)
            _accumulate_quote_volume(bucket, quote=quote, volume=volume)
            bucket["trades"] += 1
            if net > 0.0:
                bucket["wins"] += 1
            elif net < 0.0:
                bucket["losses"] += 1
            _accumulate_side_split(
                bucket, net=net, position_side=position_side
            )
            _accumulate_symbol(
                bucket, symbol=symbol, gross=gross, fee=fee, net=net,
                volume=volume, quote=quote, side=side,
                position_side=position_side,
            )

        for key, days, _label in TRAILING_WINDOWS:
            if last_ts is not None and ts >= last_ts - days * _MS_PER_DAY:
                tb = trailing[key]
                tb["gross"] = float(tb["gross"] + gross)
                tb["fee"] = float(tb["fee"] + fee)
                tb["net"] = float(tb["net"] + net)
                tb["volume"] = float(tb["volume"] + volume)
                _accumulate_quote_volume(tb, quote=quote, volume=volume)
                tb["trades"] += 1
                if net > 0.0:
                    tb["wins"] += 1
                elif net < 0.0:
                    tb["losses"] += 1
                _accumulate_side_split(
                    tb, net=net, position_side=position_side
                )
                _accumulate_symbol(
                    tb, symbol=symbol, gross=gross, fee=fee, net=net,
                    volume=volume, quote=quote, side=side,
                    position_side=position_side,
                )

        symbol_bucket = symbols.setdefault(
            symbol,
            {
                "symbol": symbol,
                "gross": 0.0,
                "fee": 0.0,
                "net": 0.0,
                "volume": 0.0,
                "volume_by_quote": {},
                "trades": 0,
                "buys": 0,
                "sells": 0,
                "wins": 0,
                "losses": 0,
            },
        )
        symbol_bucket["gross"] = float(symbol_bucket["gross"] + gross)
        symbol_bucket["fee"] = float(symbol_bucket["fee"] + fee)
        symbol_bucket["net"] = float(symbol_bucket["net"] + net)
        symbol_bucket["volume"] = float(symbol_bucket["volume"] + volume)
        _accumulate_quote_volume(symbol_bucket, quote=quote, volume=volume)
        symbol_bucket["trades"] += 1
        if side == "buy":
            symbol_bucket["buys"] += 1
        elif side == "sell":
            symbol_bucket["sells"] += 1
        if net > 0.0:
            symbol_bucket["wins"] += 1
        elif net < 0.0:
            symbol_bucket["losses"] += 1

    symbol_rows: List[Dict[str, Any]] = []
    for symbol_bucket in symbols.values():
        decided = symbol_bucket["wins"] + symbol_bucket["losses"]
        symbol_bucket["win_rate"] = (
            symbol_bucket["wins"] / decided if decided else None
        )
        # All-time net/fee contribution relative to the account totals.
        symbol_bucket["net_ratio"] = (
            symbol_bucket["net"] / net_total if net_total else None
        )
        symbol_bucket["fee_ratio"] = (
            abs(symbol_bucket["fee"]) / abs(fee_total) if fee_total else None
        )
        symbol_rows.append(symbol_bucket)
    symbol_rows.sort(key=lambda row: row["net"], reverse=True)
    symbol_count = len(symbol_rows)
    symbol_rows = symbol_rows[:MAX_SYMBOL_ROWS]

    decided = wins + losses
    result = {
        "summary": {
            "gross_pnl": gross_total,
            "fee_paid": fee_total,
            "net_pnl": net_total,
            "volume": volume_total,
            "volume_by_quote": volume_by_quote_total,
            "trades": trades,
            "buys": buys,
            "sells": sells,
            "wins": wins,
            "losses": losses,
            "win_rate": (wins / decided) if decided else None,
            "first_event_ts": first_ts,
            "last_event_ts": last_ts,
            "pending_pnl_count": pending_count,
            "pending_pnl_sum": pending_sum,
            "synthetic_pnl_count": synthetic_count,
            "synthetic_pnl_sum": synthetic_sum,
            "unrecognized_pnl_count": unrecognized_count,
            "unrecognized_pnl_sum": unrecognized_sum,
        },
        "daily": _finalize_periods(
            daily, baseline_equity=baseline_equity, total_net=net_total
        ),
        "weekly": _finalize_periods(
            weekly, baseline_equity=baseline_equity, total_net=net_total
        ),
        "monthly": _finalize_periods(
            monthly, baseline_equity=baseline_equity, total_net=net_total
        ),
        "symbols": symbol_rows,
        "symbol_count": symbol_count,
    }
    for key, _days, _label in TRAILING_WINDOWS:
        result[key] = _finalize_trailing_bucket(
            trailing[key],
            baseline_equity=baseline_equity,
            total_net=net_total,
        )
    return result


def _unavailable(
    *,
    exchange: str,
    user: str,
    reason: str,
    error_type: str = "",
) -> Dict[str, Any]:
    payload: Dict[str, Any] = {
        "exchange": exchange,
        "user": user,
        "available": False,
        "unavailable_reason": reason,
    }
    if error_type:
        payload["error_type"] = error_type
    return payload


def build_account_pnl_stats(
    *,
    fill_cache_root: Path,
    exchange: str,
    user: str,
    baseline_equity: Optional[float] = None,
) -> Dict[str, Any]:
    """Load one account's fill cache and return its PnL statistics payload.

    Read-only and offline: never instantiates a bot, never reads credentials
    and never touches the network. Missing caches, legacy-contract caches and
    unreadable files surface as ``available: false`` with a bounded reason;
    legacy rows are never mixed into current-contract totals.
    """
    baseline_equity = _valid_baseline_equity(baseline_equity)
    root = Path(fill_cache_root) / exchange / user
    if not root.is_dir():
        return _unavailable(
            exchange=exchange, user=user, reason="no_fill_cache"
        )
    try:
        fem = _load_fill_events_module()
    except Exception as exc:
        logger.warning(
            "[pnl-stats] fill-events reader unavailable | error_type=%s",
            type(exc).__name__,
        )
        return _unavailable(
            exchange=exchange,
            user=user,
            reason="fill_reader_unavailable",
            error_type=type(exc).__name__,
        )
    try:
        # The directory exists, so the cache constructor's mkdir is a no-op.
        cache = fem.FillEventCache(root)
        events = cache.load()
        coverage = cache.get_coverage_summary()
    except fem.FillEventCacheContractError as exc:
        logger.warning(
            "[pnl-stats] fill cache rejected for %s/%s | error_type=%s",
            exchange,
            user,
            type(exc).__name__,
        )
        return _unavailable(
            exchange=exchange,
            user=user,
            reason="fill_cache_contract",
            error_type=type(exc).__name__,
        )
    except Exception as exc:
        logger.warning(
            "[pnl-stats] fill cache load failed for %s/%s | error_type=%s",
            exchange,
            user,
            type(exc).__name__,
        )
        return _unavailable(
            exchange=exchange,
            user=user,
            reason="fill_cache_error",
            error_type=type(exc).__name__,
        )
    try:
        stats = aggregate_events(events, baseline_equity=baseline_equity)
    except Exception as exc:
        logger.warning(
            "[pnl-stats] aggregation failed for %s/%s | error_type=%s",
            exchange,
            user,
            type(exc).__name__,
        )
        return _unavailable(
            exchange=exchange,
            user=user,
            reason="stats_error",
            error_type=type(exc).__name__,
        )
    stats.update(
        {
            "exchange": exchange,
            "user": user,
            "available": True,
            "baseline_equity": baseline_equity,
            "baseline_source": (
                "monitor_snapshot" if baseline_equity is not None else None
            ),
            "events_loaded": len(events),
            "coverage": {
                "history_scope": coverage.get("history_scope"),
                "covered_start_ms": coverage.get("covered_start_ms"),
                "oldest_event_ts": coverage.get("oldest_event_ts"),
                "newest_event_ts": coverage.get("newest_event_ts"),
                "last_refresh_ms": coverage.get("last_refresh_ms"),
                "total_gaps": coverage.get("total_gaps"),
                "retryable_gaps": coverage.get("retryable_gaps"),
            },
        }
    )
    return stats

def _fills_unavailable(**kwargs) -> Dict[str, Any]:
    payload = _unavailable(**kwargs)
    payload["fills"] = []
    return payload


def build_account_fills(
    *,
    fill_cache_root: Path,
    exchange: str,
    user: str,
    limit: int = 200,
    symbol: Optional[str] = None,
) -> Dict[str, Any]:
    """Newest-first list of individual fill events for the dashboard fills panel.

    Same read-only offline source and failure semantics as
    ``build_account_pnl_stats``: missing/legacy/unreadable caches surface as
    ``available: false`` with a bounded reason and no invented rows. Rows carry
    their ``pnl_class`` so the panel can color authoritative PnL and mute
    pending/synthetic entries instead of hiding them.
    """
    root = Path(fill_cache_root) / exchange / user
    if not root.is_dir():
        return _fills_unavailable(exchange=exchange, user=user, reason="no_fill_cache")
    try:
        fem = _load_fill_events_module()
    except Exception as exc:
        logger.warning(
            "[fills] fill-events reader unavailable | error_type=%s",
            type(exc).__name__,
        )
        return _fills_unavailable(
            exchange=exchange,
            user=user,
            reason="fill_reader_unavailable",
            error_type=type(exc).__name__,
        )
    try:
        # The directory exists, so the cache constructor's mkdir is a no-op.
        cache = fem.FillEventCache(root)
        events = cache.load()
        coverage = cache.get_coverage_summary()
    except fem.FillEventCacheContractError as exc:
        logger.warning(
            "[fills] fill cache rejected for %s/%s | error_type=%s",
            exchange, user, type(exc).__name__,
        )
        return _fills_unavailable(
            exchange=exchange,
            user=user,
            reason="fill_cache_contract",
            error_type=type(exc).__name__,
        )
    except Exception as exc:
        logger.warning(
            "[fills] fill cache load failed for %s/%s | error_type=%s",
            exchange, user, type(exc).__name__,
        )
        return _fills_unavailable(
            exchange=exchange,
            user=user,
            reason="fill_cache_error",
            error_type=type(exc).__name__,
        )
    try:
        bounded_limit = max(1, min(int(limit), MAX_FILL_ROWS))
    except (TypeError, ValueError):
        bounded_limit = 200
    rows: List[Dict[str, Any]] = []
    skipped_rows = 0
    net_of = fem.fill_event_net_pnl
    for ev in sorted(
        events, key=lambda item: int(getattr(item, "timestamp", 0) or 0), reverse=True
    ):
        if symbol and str(getattr(ev, "symbol", "") or "") != symbol:
            continue
        if len(rows) >= bounded_limit:
            break
        try:
            rows.append(
                {
                    "ts_ms": int(getattr(ev, "timestamp", 0) or 0),
                    "symbol": str(getattr(ev, "symbol", "") or ""),
                    "side": str(getattr(ev, "side", "") or "").lower(),
                    "position_side": str(
                        getattr(ev, "position_side", "") or ""
                    ).lower(),
                    "order_type": str(getattr(ev, "pb_order_type", "") or ""),
                    "qty": float(getattr(ev, "qty", 0.0) or 0.0),
                    "price": float(getattr(ev, "price", 0.0) or 0.0),
                    "pnl": float(getattr(ev, "pnl", 0.0) or 0.0),
                    "fee_paid": float(getattr(ev, "fee_paid", 0.0) or 0.0),
                    "net": float(net_of(ev)),
                    "pnl_class": _event_class(ev),
                }
            )
        except (TypeError, ValueError):
            skipped_rows += 1
    return {
        "type": "fills",
        "exchange": exchange,
        "user": user,
        "available": True,
        "limit": bounded_limit,
        "requested_limit": limit,
        "symbol_filter": symbol,
        "fills": rows,
        "skipped_rows": skipped_rows,
        "events_loaded": len(events),
        "coverage": {
            "history_scope": coverage.get("history_scope"),
            "covered_start_ms": coverage.get("covered_start_ms"),
            "oldest_event_ts": coverage.get("oldest_event_ts"),
            "newest_event_ts": coverage.get("newest_event_ts"),
            "last_refresh_ms": coverage.get("last_refresh_ms"),
        },
    }
