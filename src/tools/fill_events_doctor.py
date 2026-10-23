"""Audit and repair cached fill-event anomalies."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from datetime import date, datetime, time, timezone
from pathlib import Path

# Ensure we can import modules from src/
SRC_ROOT = Path(__file__).resolve().parents[1]
if str(SRC_ROOT) not in sys.path:
    sys.path.append(str(SRC_ROOT))

from fill_events_manager import BaseFetcher, FillEventsManager, _parse_log_level
from logging_setup import configure_logging


class _NoopFetcher(BaseFetcher):
    async def fetch(self, since_ms, until_ms, detail_cache, on_batch=None):
        if on_batch:
            on_batch([])
        return []


def _parse_bound_ms(parser: argparse.ArgumentParser, value: str, *, end_of_day: bool) -> int:
    """Accept an epoch-ms integer, ISO date, or ISO datetime as a prune bound."""
    text = str(value).strip()
    if text.isdigit():
        return int(text)
    try:
        parsed_date = date.fromisoformat(text)
    except ValueError:
        parsed_date = None
    if parsed_date is not None:
        moment = datetime.combine(
            parsed_date, time.max if end_of_day else time.min, tzinfo=timezone.utc
        )
        return int(moment.timestamp() * 1000)
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        parser.error(f"invalid prune bound {value!r}; use epoch ms, YYYY-MM-DD, or ISO datetime")
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return int(moment.timestamp() * 1000)


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Audit and repair fill-events cache anomalies")
    parser.add_argument("--exchange", required=True, help="Exchange id (e.g. bybit)")
    parser.add_argument("--user", required=True, help="User/account name")
    parser.add_argument(
        "--cache-root",
        default="caches/fill_events",
        help="Root fill-events cache directory (default: caches/fill_events)",
    )
    parser.add_argument(
        "--repair",
        action="store_true",
        help="Auto-repair detected anomalies in cache files",
    )
    parser.add_argument(
        "--prune-symbols",
        action="append",
        default=None,
        help=(
            "Comma-separated symbol list to prune by exact match (repeatable). "
            "Selecting any prune option switches the tool to prune mode."
        ),
    )
    parser.add_argument(
        "--prune-since",
        default=None,
        help="Inclusive prune lower bound: epoch ms, YYYY-MM-DD, or ISO datetime",
    )
    parser.add_argument(
        "--prune-until",
        default=None,
        help="Inclusive prune upper bound: epoch ms, YYYY-MM-DD, or ISO datetime",
    )
    parser.add_argument(
        "--prune-apply",
        action="store_true",
        help="Execute the prune; without it the tool only reports what would be removed",
    )
    parser.add_argument(
        "--logging-level",
        default="info",
        help="Logging level name or integer (warning=0, info=1, debug=2, trace=3)",
    )
    return parser


async def _run_prune(args: argparse.Namespace, manager: FillEventsManager) -> int:
    parser = _build_parser()
    symbols: list[str] = []
    for group in args.prune_symbols or []:
        symbols.extend(part.strip() for part in str(group).split(",") if part.strip())
    since_ms = _parse_bound_ms(parser, args.prune_since, end_of_day=False) if args.prune_since else None
    until_ms = _parse_bound_ms(parser, args.prune_until, end_of_day=True) if args.prune_until else None
    report = await manager.prune_events(
        symbols=symbols,
        since_ms=since_ms,
        until_ms=until_ms,
        apply=bool(args.prune_apply),
    )
    print(json.dumps(report, indent=2, sort_keys=True))
    if report.get("error") or report.get("supported") is False:
        return 1
    if report.get("matched_events", 0) and not args.prune_apply:
        return 2
    if report.get("pruned_events", 0) != report.get("matched_events", 0):
        return 1
    return 0


async def _run(args: argparse.Namespace) -> int:
    manager = FillEventsManager(
        exchange=str(args.exchange).lower(),
        user=str(args.user),
        fetcher=_NoopFetcher(),
        cache_path=Path(args.cache_root) / str(args.exchange).lower() / str(args.user),
    )
    if args.prune_symbols or args.prune_since or args.prune_until or args.prune_apply:
        return await _run_prune(args, manager)
    report = await manager.run_doctor(auto_repair=bool(args.repair))
    print(json.dumps(report, indent=2, sort_keys=True))
    if report.get("anomaly_events", 0) and not args.repair:
        return 2
    if report.get("anomaly_events_after", 0):
        return 1
    return 0


def main() -> int:
    parser = _build_parser()
    args = parser.parse_args()
    configure_logging(_parse_log_level(args.logging_level))
    return asyncio.run(_run(args))


if __name__ == "__main__":
    raise SystemExit(main())
