from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, BinaryIO, Optional
from urllib.parse import urlsplit

from aiohttp import ClientError, ClientSession, ClientTimeout, web

import monitor_pnl_stats
import monitor_notifier
import monitor_branding
from monitor_container_control import list_containers as _list_containers, operate_container as _operate_container
from monitor_auth import AUTH_ORIGINS_KEY, auth_middleware, authenticated as _authenticated, auth_enabled as _auth_enabled, _same_origin_request, login as _auth_login, logout as _auth_logout, status as _auth_status


MonitorKey = tuple[str, str]
DASHBOARD_STATIC_DIR = Path(__file__).resolve().parent / "monitor_dashboard_static"
_PRIME_SCAN_BYTES = 64 * 1024
_ANCHOR_HEAD_BYTES = 256
_ANCHOR_TAIL_BYTES = 64
_POLL_YIELD_MESSAGES = 32
_TRADING_STALL_AFTER_MS = 300_000
_DASHBOARD_ASSETS = {
    "dashboard.css": ("dashboard.css", "text/css"),
    "dashboard.js": ("dashboard.js", "application/javascript"),
}
_CMC_CACHE: tuple[float, list[dict[str, Any]]] | None = None
_CMC_CACHE_TTL_SECONDS = 900
_CMC_FETCH_LOCK = asyncio.Lock()
_WS_AUTH_RECHECK_SECONDS = 10.0


@dataclass
class _PathState:
    dev: int
    ino: int
    offset: int
    size: int
    mtime_ns: int
    ctime_ns: int
    anchor: tuple[bytes, bytes]

    @staticmethod
    def content_anchor(file: BinaryIO, offset: int) -> tuple[bytes, bytes]:
        file.seek(0)
        head = file.read(min(offset, _ANCHOR_HEAD_BYTES))
        if offset <= len(head):
            return head, head[-_ANCHOR_TAIL_BYTES:]
        tail_size = min(offset, _ANCHOR_TAIL_BYTES)
        file.seek(offset - tail_size)
        return head, file.read(tail_size)

    @classmethod
    def capture(cls, file: BinaryIO, stat: os.stat_result, offset: int) -> _PathState:
        return cls(
            stat.st_dev,
            stat.st_ino,
            offset,
            stat.st_size,
            stat.st_mtime_ns,
            stat.st_ctime_ns,
            cls.content_anchor(file, offset),
        )


@dataclass
class _BotPresence:
    first_seen_ts_ms: int
    last_seen_ts_ms: int
    last_activity_ts_ms: int = 0
    last_snapshot_ts_ms: int = 0
    last_event_ts_ms: int = 0
    last_history_ts_ms: int = 0
    last_snapshot_seq: int = 0
    last_cycle_ts_ms: int | None = None


class MonitorRelay:
    def __init__(
        self,
        *,
        monitor_root: str,
        poll_interval_ms: int = 250,
        subscriber_queue_size: int = 1000,
        ws_replay_limit: int = 50,
        fill_cache_root: str = "caches/fill_events",
        pnl_stats_ttl_ms: int = 10000,
        notifier: Optional[monitor_notifier.MonitorNotifier] = None,
    ) -> None:
        self.monitor_root = Path(monitor_root).expanduser()
        self.poll_interval_ms = max(50, int(poll_interval_ms))
        self.subscriber_queue_size = max(1, int(subscriber_queue_size))
        self.ws_replay_limit = max(0, int(ws_replay_limit))
        self.fill_cache_root = Path(fill_cache_root).expanduser()
        self.pnl_stats_ttl_ms = max(0, int(pnl_stats_ttl_ms))
        self.notifier = notifier
        self.started_at_monotonic = time.monotonic()
        self._path_states: dict[Path, _PathState] = {}
        self._subscribers: dict[asyncio.Queue, Optional[MonitorKey]] = {}
        self._json_cache: dict[Path, tuple[tuple[int, int, int, int], Any, Optional[str]]] = {}
        self._bot_presence: dict[MonitorKey, _BotPresence] = {}
        self._pnl_stats_cache: dict[MonitorKey, tuple[float, dict]] = {}
        self._fills_cache: dict[tuple[MonitorKey, int, Optional[str]], tuple[float, dict]] = {}
        self._poll_task: Optional[asyncio.Task] = None
        self._stop_event = asyncio.Event()
        self._initial_prime_completed = False
        self._notifier_snapshot_state: dict[MonitorKey, tuple[int, int]] = {}

    def discover_keys(self) -> list[MonitorKey]:
        if not self.monitor_root.exists():
            return []
        keys: list[MonitorKey] = []
        for exchange_dir in sorted(self.monitor_root.iterdir()):
            if not exchange_dir.is_dir():
                continue
            for user_dir in sorted(exchange_dir.iterdir()):
                if not user_dir.is_dir():
                    continue
                if (user_dir / "manifest.json").exists():
                    keys.append((exchange_dir.name, user_dir.name))
        return keys

    def _manifest_path(self, key: MonitorKey) -> Path:
        return self._bot_root(key) / "manifest.json"

    def _snapshot_path(self, key: MonitorKey) -> Path:
        return self._bot_root(key) / "state.latest.json"

    def _bot_root(self, key: MonitorKey) -> Path:
        exchange, user = key
        return self.monitor_root / exchange / user

    def _events_current_path(self, key: MonitorKey) -> Path:
        return self._bot_root(key) / "events" / "current.ndjson"

    def _history_current_paths(self, key: MonitorKey) -> list[Path]:
        history_dir = self._bot_root(key) / "history"
        if not history_dir.exists():
            return []
        return sorted(history_dir.glob("*.current.ndjson"))

    def _current_paths_for_key(self, key: MonitorKey) -> list[Path]:
        return [self._events_current_path(key), *self._history_current_paths(key)]

    def _read_cached_json(self, path: Path) -> Any:
        try:
            file_stat = path.stat()
        except OSError:
            self._json_cache.pop(path, None)
            raise
        signature = (
            file_stat.st_dev, file_stat.st_ino, file_stat.st_mtime_ns, file_stat.st_size
        )
        cached = self._json_cache.get(path)
        if cached is not None and cached[0] == signature:
            _, data, error = cached
        else:
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                error = None
            except ValueError as exc:
                data, error = None, str(exc)
            self._json_cache[path] = (signature, data, error)
        if error is not None:
            raise ValueError(error)
        return data

    def _load_json(self, path: Path) -> dict[str, Any]:
        try:
            data = self._read_cached_json(path)
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def _path_mtime_ms(self, path: Path) -> int:
        try:
            return int(path.stat().st_mtime * 1000.0)
        except FileNotFoundError:
            return 0

    def _extract_manifest_snapshot_interval_ms(self, manifest: dict[str, Any]) -> int:
        raw = manifest.get("config", {}).get("snapshot_interval_seconds")
        try:
            value = float(raw)
        except Exception:
            value = 0.0
        return max(0, int(value * 1000.0))

    def _key_stale_after_ms(self, key: MonitorKey) -> int:
        manifest = self._load_json(self._manifest_path(key))
        snapshot_interval_ms = self._extract_manifest_snapshot_interval_ms(manifest)
        return max(90_000, snapshot_interval_ms * 12 if snapshot_interval_ms else 0)

    def _key_prune_after_ms(self, key: MonitorKey) -> int:
        stale_after_ms = self._key_stale_after_ms(key)
        return max(300_000, stale_after_ms * 4)

    def _ensure_presence_entry(
        self,
        key: MonitorKey,
        *,
        now_ms: Optional[int] = None,
    ) -> _BotPresence:
        now_ms = self._now_ms() if now_ms is None else int(now_ms)
        entry = self._bot_presence.get(key)
        if entry is None:
            entry = _BotPresence(first_seen_ts_ms=now_ms, last_seen_ts_ms=now_ms)
            self._bot_presence[key] = entry
        return entry

    def _now_ms(self) -> int:
        return int(time.time() * 1000.0)

    def _presence_reference_ts_ms(self, key: MonitorKey) -> int:
        entry = self._bot_presence.get(key)
        if entry is None:
            return 0
        return max(
            int(entry.last_activity_ts_ms or 0),
            int(entry.last_snapshot_ts_ms or 0),
            int(entry.last_event_ts_ms or 0),
            int(entry.last_history_ts_ms or 0),
        )

    def _presence_status(
        self,
        key: MonitorKey,
        *,
        now_ms: Optional[int] = None,
    ) -> str:
        now_ms = self._now_ms() if now_ms is None else int(now_ms)
        entry = self._bot_presence.get(key)
        if entry is None:
            return "offline"
        reference_ts_ms = self._presence_reference_ts_ms(key)
        if reference_ts_ms <= 0:
            return "offline"
        age_ms = max(0, now_ms - reference_ts_ms)
        if age_ms <= self._key_stale_after_ms(key):
            return "active"
        if age_ms <= self._key_prune_after_ms(key):
            return "stale"
        return "offline"

    def _refresh_presence(self, *, now_ms: Optional[int] = None) -> None:
        now_ms = self._now_ms() if now_ms is None else int(now_ms)
        keys = self.discover_keys()
        roots = {self._bot_root(key) for key in keys}
        for path in list(self._json_cache):
            if path.parent not in roots:
                del self._json_cache[path]
        for key in keys:
            entry = self._ensure_presence_entry(key, now_ms=now_ms)
            entry.last_seen_ts_ms = now_ms
            manifest = self._load_json(self._manifest_path(key))
            snapshot = self._load_json(self._snapshot_path(key))
            last_activity_ts_ms = max(
                (self._path_mtime_ms(path) for path in (
                    self._manifest_path(key), self._snapshot_path(key),
                    *self._current_paths_for_key(key),
                )),
                default=0,
            )
            if last_activity_ts_ms > entry.last_activity_ts_ms:
                entry.last_activity_ts_ms = last_activity_ts_ms
            snapshot_meta = snapshot.get("meta")
            if not isinstance(snapshot_meta, dict):
                snapshot_meta = {}
            snapshot_ts_ms = int(snapshot_meta.get("snapshot_ts_ms", 0) or 0)
            entry.last_cycle_ts_ms = self._snapshot_cycle_timestamp(snapshot, snapshot_meta)
            if snapshot_ts_ms > entry.last_snapshot_ts_ms:
                entry.last_snapshot_ts_ms = snapshot_ts_ms
            snapshot_seq = int(snapshot_meta.get("seq", 0) or 0)
            if snapshot_seq > entry.last_snapshot_seq:
                entry.last_snapshot_seq = snapshot_seq
            manifest_updated_ts_ms = int(manifest.get("updated_ts_ms", 0) or 0)
            if manifest_updated_ts_ms > entry.last_activity_ts_ms:
                entry.last_activity_ts_ms = manifest_updated_ts_ms

    @staticmethod
    def _snapshot_cycle_timestamp(snapshot: dict, meta: dict) -> int | None:
        if "ts_ms" in meta:
            cycle = meta.get("current_cycle_ts_ms")
            return cycle if type(cycle) is int and cycle > 0 else None
        # Older snapshots wrote the snapshot time into current_cycle_ts_ms.
        # The ordinary progress observation still carries the real cycle age.
        health = snapshot.get("health")
        progress = health.get("ordinary_progress") if isinstance(health, dict) else None
        if not isinstance(progress, dict):
            return None
        age = progress.get("last_outer_cycle_age_ms")
        built = meta.get("current_cycle_ts_ms", meta.get("snapshot_ts_ms"))
        return built - age if type(age) is int and type(built) is int and 0 <= age < built else None

    @staticmethod
    def _trading_progress(cycle_ts: int | None, now_ms: int) -> dict[str, int | bool | None]:
        if cycle_ts is None or cycle_ts > now_ms:
            return {"last_cycle_age_ms": None, "trading_stalled": None}
        age_ms = now_ms - cycle_ts
        return {"last_cycle_age_ms": age_ms, "trading_stalled": age_ms >= _TRADING_STALL_AFTER_MS}

    def _presence_payload(
        self,
        key: MonitorKey,
        *,
        now_ms: Optional[int] = None,
    ) -> dict[str, Any]:
        now_ms = self._now_ms() if now_ms is None else int(now_ms)
        entry = self._ensure_presence_entry(key, now_ms=now_ms)
        return {
            "status": self._presence_status(key, now_ms=now_ms),
            "first_seen_ts_ms": entry.first_seen_ts_ms,
            "last_seen_ts_ms": entry.last_seen_ts_ms,
            "last_activity_ts_ms": self._presence_reference_ts_ms(key),
            "last_snapshot_ts_ms": entry.last_snapshot_ts_ms,
            "last_snapshot_seq": entry.last_snapshot_seq,
            "last_event_ts_ms": entry.last_event_ts_ms,
            "last_history_ts_ms": entry.last_history_ts_ms,
            **self._trading_progress(entry.last_cycle_ts_ms, now_ms),
            "stale_after_ms": self._key_stale_after_ms(key),
            "prune_after_ms": self._key_prune_after_ms(key),
        }

    def _is_key_active(self, key: MonitorKey, *, now_ms: Optional[int] = None) -> bool:
        return self._presence_status(key, now_ms=now_ms) == "active"

    def active_keys(self) -> list[MonitorKey]:
        now_ms = self._now_ms()
        self._refresh_presence(now_ms=now_ms)
        return [
            key
            for key in self.discover_keys()
            if self._presence_status(key, now_ms=now_ms) == "active"
        ]

    def visible_keys(self) -> list[MonitorKey]:
        now_ms = self._now_ms()
        self._refresh_presence(now_ms=now_ms)
        return [
            key
            for key in self.discover_keys()
            if self._presence_status(key, now_ms=now_ms) in {"active", "stale"}
        ]

    def matching_keys(
        self,
        *,
        exchange: Optional[str],
        user: Optional[str],
        active_only: bool = True,
    ) -> list[MonitorKey]:
        keys = self.visible_keys() if active_only else self.discover_keys()
        if exchange and user:
            key = (str(exchange), str(user))
            if key not in keys:
                raise FileNotFoundError(f"monitor root not found for {exchange}/{user}")
            return [key]
        if exchange or user:
            raise ValueError("both exchange and user are required when selecting a monitor root")
        return keys

    def resolve_key(
        self,
        *,
        exchange: Optional[str],
        user: Optional[str],
    ) -> MonitorKey:
        keys = self.matching_keys(exchange=exchange, user=user)
        if exchange and user:
            return keys[0]
        if not keys:
            raise FileNotFoundError(f"no active monitor roots found under {self.monitor_root}")
        if len(keys) == 1:
            return keys[0]
        raise LookupError("multiple monitor roots available; specify exchange and user")

    def load_snapshot(self, key: MonitorKey) -> dict:
        path = self._snapshot_path(key)
        try:
            return self._read_cached_json(path)
        except FileNotFoundError as exc:
            raise FileNotFoundError(f"snapshot not found for {key[0]}/{key[1]}") from exc

    def load_snapshot_messages(
        self,
        *,
        exchange: Optional[str],
        user: Optional[str],
    ) -> list[dict]:
        messages: list[dict] = []
        for key in self.matching_keys(exchange=exchange, user=user):
            try:
                snapshot = self.load_snapshot(key)
            except FileNotFoundError:
                continue
            messages.append(self.build_snapshot_message(key, snapshot))
        return messages

    def build_snapshot_message(self, key: MonitorKey, snapshot: dict) -> dict:
        meta = snapshot.get("meta", {}) if isinstance(snapshot, dict) else {}
        now_ms = self._now_ms()
        relay_meta = self._presence_payload(key, now_ms=now_ms)
        relay_meta.update(self._trading_progress(self._snapshot_cycle_timestamp(snapshot, meta), now_ms))
        return {
            "type": "snapshot",
            "exchange": key[0],
            "user": key[1],
            "seq": meta.get("seq"),
            "ts": meta.get("snapshot_ts_ms"),
            "relay": relay_meta,
            "payload": snapshot,
        }

    def build_snapshot_bundle(self, messages: list[dict]) -> dict:
        now_ms = self._now_ms()
        active_count = sum(
            1 for message in messages if (message.get("relay") or {}).get("status") == "active"
        )
        stale_count = sum(
            1 for message in messages if (message.get("relay") or {}).get("status") == "stale"
        )
        return {
            "type": "snapshot_bundle",
            "ts": now_ms,
            "count": len(messages),
            "active_count": active_count,
            "stale_count": stale_count,
            "bots": messages,
        }

    def _baseline_equity(self, key: MonitorKey) -> Optional[float]:
        # Best-effort return-rate baseline from the last persisted snapshot.
        # Missing or malformed equity stays unavailable; never invent a value.
        try:
            snapshot = self.load_snapshot(key)
        except Exception:
            return None
        equity = (snapshot.get("account") or {}).get("equity")
        try:
            value = float(equity)
        except (TypeError, ValueError):
            return None
        return value if math.isfinite(value) else None

    def _pnl_stats_for_key(self, key: MonitorKey) -> dict:
        now_monotonic = time.monotonic()
        cached = self._pnl_stats_cache.get(key)
        if cached is not None and cached[0] > now_monotonic:
            return cached[1]
        payload = monitor_pnl_stats.build_account_pnl_stats(
            fill_cache_root=self.fill_cache_root,
            exchange=key[0],
            user=key[1],
            baseline_equity=self._baseline_equity(key),
        )
        if self.pnl_stats_ttl_ms > 0:
            self._pnl_stats_cache[key] = (
                now_monotonic + self.pnl_stats_ttl_ms / 1000.0,
                payload,
            )
            self._prune_pnl_stats_cache(now_monotonic=now_monotonic)
        return payload

    def _prune_pnl_stats_cache(self, *, now_monotonic: float) -> None:
        if len(self._pnl_stats_cache) <= 64:
            return
        for key in [
            key
            for key, (expires_at, _) in self._pnl_stats_cache.items()
            if expires_at <= now_monotonic
        ]:
            self._pnl_stats_cache.pop(key, None)
        while len(self._pnl_stats_cache) > 64:
            self._pnl_stats_cache.pop(next(iter(self._pnl_stats_cache)), None)

    def build_pnl_stats(
        self,
        *,
        exchange: Optional[str],
        user: Optional[str],
    ) -> dict:
        # Offline bots still have statistics: select from discovered roots
        # rather than the active/stale presence filter used by snapshots.
        keys = self.matching_keys(
            exchange=exchange, user=user, active_only=False
        )
        if not keys:
            raise FileNotFoundError(
                f"no monitor roots found under {self.monitor_root}"
            )
        return {
            "type": "pnl_stats_bundle",
            "ts": self._now_ms(),
            "accounts": [self._pnl_stats_for_key(key) for key in keys],
        }

    def _fills_for_key(
        self,
        key: MonitorKey,
        *,
        limit: int,
        symbol: Optional[str],
    ) -> dict:
        cache_key = (key, limit, symbol)
        now_monotonic = time.monotonic()
        cached = self._fills_cache.get(cache_key)
        if cached is not None and cached[0] > now_monotonic:
            return cached[1]
        payload = monitor_pnl_stats.build_account_fills(
            fill_cache_root=self.fill_cache_root,
            exchange=key[0],
            user=key[1],
            limit=limit,
            symbol=symbol,
        )
        if self.pnl_stats_ttl_ms > 0:
            self._fills_cache[cache_key] = (
                now_monotonic + self.pnl_stats_ttl_ms / 1000.0,
                payload,
            )
            if len(self._fills_cache) > 64:
                for stale in [
                    item
                    for item, (expires_at, _) in self._fills_cache.items()
                    if expires_at <= now_monotonic
                ]:
                    self._fills_cache.pop(stale, None)
                while len(self._fills_cache) > 64:
                    self._fills_cache.pop(next(iter(self._fills_cache)), None)
        return payload

    def build_fills(
        self,
        *,
        exchange: Optional[str],
        user: Optional[str],
        limit: int,
        symbol: Optional[str] = None,
    ) -> dict:
        # A fills list is per account; exactly one root must be selected.
        key = self.resolve_key(exchange=exchange, user=user)
        return self._fills_for_key(key, limit=limit, symbol=symbol)

    def build_health_payload(self) -> dict:
        now_ms = self._now_ms()
        self._refresh_presence(now_ms=now_ms)
        discovered = self.discover_keys()
        subscribers = {}
        bots = []
        for exchange, user in discovered:
            count = 0
            key = (exchange, user)
            for subscription in self._subscribers.values():
                if subscription is None or subscription == key:
                    count += 1
            subscribers[f"{exchange}/{user}"] = count
            presence = self._presence_payload(key, now_ms=now_ms)
            bots.append({
                "exchange": exchange,
                "user": user,
                "active": presence["status"] == "active",
                "status": presence["status"],
                "last_activity_ts_ms": presence["last_activity_ts_ms"],
                "last_cycle_age_ms": presence["last_cycle_age_ms"],
                "trading_stalled": presence["trading_stalled"],
            })
        return {
            "status": "ok",
            "monitor_root": str(self.monitor_root),
            "poll_interval_ms": self.poll_interval_ms,
            "ws_replay_limit": self.ws_replay_limit,
            "uptime_ms": int((time.monotonic() - self.started_at_monotonic) * 1000.0),
            "bots": bots,
            "subscribers": subscribers,
            "notifier": (
                self.notifier.status()
                if self.notifier is not None
                else {"enabled": False}
            ),
        }

    def subscribe(self, key: Optional[MonitorKey] = None) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue(maxsize=self.subscriber_queue_size)
        self._subscribers[queue] = key
        return queue

    def unsubscribe(
        self,
        queue_or_key: asyncio.Queue | MonitorKey,
        queue: Optional[asyncio.Queue] = None,
    ) -> None:
        if queue is None:
            target = queue_or_key
        else:
            target = queue
        self._subscribers.pop(target, None)

    async def start(self) -> None:
        if self._poll_task is not None:
            return
        self._prime_offsets()
        self._initial_prime_completed = True
        self._stop_event.clear()
        self._poll_task = asyncio.create_task(self._run_poll_loop())

    async def stop(self) -> None:
        task = self._poll_task
        if task is not None:
            self._stop_event.set()
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
            self._poll_task = None
        if self.notifier is not None:
            await self.notifier.flush()

    async def set_notifier(self, notifier: Optional["monitor_notifier.MonitorNotifier"]) -> None:
        """Hot-swap the notifier; rule state restarts from the next observed snapshots."""
        previous = self.notifier
        self.notifier = notifier
        if previous is not None:
            await previous.flush()

    @staticmethod
    def _prime_offset(file: BinaryIO, size: int) -> int:
        if size == 0:
            return 0
        file.seek(size - 1)
        if file.read(1) == b"\n":
            return size

        # Find the start of the last row without reading the previous rows.
        scan_start = size
        while scan_start > 0:
            scan_end = scan_start
            scan_start = max(0, scan_end - _PRIME_SCAN_BYTES)
            file.seek(scan_start)
            newline = file.read(scan_end - scan_start).rfind(b"\n")
            if newline >= 0:
                scan_start += newline + 1
                break

        return scan_start

    def _prime_offsets(self) -> None:
        for key in self.discover_keys():
            for path in self._current_paths_for_key(key):
                try:
                    with open(path, "rb") as file:
                        stat = os.fstat(file.fileno())
                        offset = self._prime_offset(file, stat.st_size)
                        self._path_states[path] = _PathState.capture(file, stat, offset)
                except FileNotFoundError:
                    continue

    async def _run_poll_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                await self.poll_once()
            except Exception as exc:
                logging.error("[monitor-relay] poll loop failed: %s", exc)
            await asyncio.sleep(self.poll_interval_ms / 1000.0)

    async def poll_once(self) -> None:
        now_ms = self._now_ms()
        self._refresh_presence(now_ms=now_ms)
        batch_size = min(_POLL_YIELD_MESSAGES, self.subscriber_queue_size)
        emitted = 0
        for key in self.discover_keys():
            for path in self._current_paths_for_key(key):
                for message in self._read_updates(path):
                    if message["type"] == "resync_required":
                        message.update(exchange=key[0], user=key[1])
                    else:
                        self._note_message(key, message, now_ms=now_ms)
                    await self._broadcast(key, message)
                    emitted += 1
                    if emitted == batch_size:
                        # Queue fan-out does not suspend. Let writers drain
                        # between batches, even when a single file is busy.
                        emitted = 0
                        await asyncio.sleep(0)
        if self.notifier is not None:
            await self._poll_notifier(now_ms=now_ms)

    async def _poll_notifier(self, *, now_ms: int) -> None:
        for key in self.discover_keys():
            path = self._snapshot_path(key)
            try:
                stat = path.stat()
            except FileNotFoundError:
                continue
            try:
                snapshot = self.load_snapshot(key)
            except FileNotFoundError:
                continue
            except Exception as exc:
                logging.warning("[monitor-relay] notifier skipped malformed snapshot for %s/%s: %s", key[0], key[1], exc)
                continue
            meta = snapshot.get("meta", {}) if isinstance(snapshot, dict) else {}
            try:
                seq = int(float(meta.get("seq", 0) or 0))
            except (TypeError, ValueError):
                seq = 0
            marker = (int(stat.st_mtime * 1000.0), seq)
            if self._notifier_snapshot_state.get(key) == marker:
                continue
            self._notifier_snapshot_state[key] = marker
            try:
                drafts = self.notifier.evaluate(key, snapshot, now_ms=now_ms)
            except Exception as exc:
                # Observability-only: rule failures never impact the poll loop.
                logging.warning("[monitor-relay] notifier evaluation failed for %s/%s: %s", key[0], key[1], exc)
                continue
            if drafts:
                await self.notifier.dispatch(drafts, now_ms=now_ms)

    def _note_message(
        self,
        key: MonitorKey,
        message: dict,
        *,
        now_ms: Optional[int] = None,
    ) -> None:
        now_ms = self._now_ms() if now_ms is None else int(now_ms)
        entry = self._ensure_presence_entry(key, now_ms=now_ms)
        message_ts_ms = self._message_ts_ms(message)
        entry.last_activity_ts_ms = max(entry.last_activity_ts_ms, message_ts_ms, now_ms)
        if message.get("type") == "event":
            entry.last_event_ts_ms = max(entry.last_event_ts_ms, message_ts_ms, now_ms)
        elif message.get("type") == "history":
            entry.last_history_ts_ms = max(entry.last_history_ts_ms, message_ts_ms, now_ms)

    def _read_updates(self, path: Path) -> list[dict]:
        state = self._path_states.get(path)
        messages: list[dict] = []
        try:
            stat = path.stat()
            if (
                state is not None
                and (state.dev, state.ino) == (stat.st_dev, stat.st_ino)
                and state.size == stat.st_size
                and (state.mtime_ns, state.ctime_ns) == (stat.st_mtime_ns, stat.st_ctime_ns)
            ):
                return []
            with open(path, "rb") as file:
                # The pathname may have rotated since the stat above. Use the
                # identity of the opened file for both the seek and the cursor.
                stat = os.fstat(file.fileno())
                if state is None and not self._initial_prime_completed:
                    offset = self._prime_offset(file, stat.st_size)
                    self._path_states[path] = _PathState.capture(file, stat, offset)
                    return []
                read_from = 0
                if state is not None:
                    if (
                        (state.dev, state.ino) == (stat.st_dev, stat.st_ino)
                        and state.offset <= stat.st_size
                        and state.anchor == _PathState.content_anchor(file, state.offset)
                    ):
                        read_from = state.offset
                    else:
                        # The predecessor may have unread rows, including when
                        # retention or compression has already removed its inode.
                        messages.append({"type": "resync_required", "reason": "current_segment_changed"})
                file.seek(read_from)
                lines = file.readlines()
                new_offset = file.tell()
                if lines and not lines[-1].endswith(b"\n"):
                    new_offset -= len(lines.pop())
                self._path_states[path] = _PathState.capture(file, stat, new_offset)
        except FileNotFoundError:
            return []
        for raw_line in lines:
            line = raw_line.strip()
            if not line:
                continue
            try:
                entry = json.loads(line)
            except Exception as exc:
                logging.warning("[monitor-relay] invalid JSON in %s: %s", path, exc)
                continue
            if not isinstance(entry, dict):
                logging.warning(
                    "[monitor-relay] non-object JSON in %s: %s", path, type(entry).__name__
                )
                continue
            if path.parent.name == "events":
                messages.append(self._build_event_message(entry))
            else:
                messages.append(self._build_history_message(entry))
        return messages

    def load_recent_messages(
        self,
        key: Optional[MonitorKey] = None,
        *,
        limit: Optional[int] = None,
    ) -> list[dict]:
        per_file_limit = self.ws_replay_limit if limit is None else max(0, int(limit))
        if per_file_limit <= 0:
            return []
        messages: list[tuple[int, int, dict]] = []
        order = 0
        keys = [key] if key is not None else self.visible_keys()
        for current_key in keys:
            for path in self._current_paths_for_key(current_key):
                for entry in self._read_recent_entries(path, per_file_limit):
                    if path.parent.name == "events":
                        message = self._build_event_message(entry)
                    else:
                        message = self._build_history_message(entry)
                    ts = self._message_ts_ms(message)
                    messages.append((ts, order, message))
                    order += 1
        messages.sort(key=lambda item: (item[0], item[1]))
        return [message for _, _, message in messages]

    def _read_recent_entries(self, path: Path, limit: int) -> list[dict]:
        if limit <= 0:
            return []
        try:
            with open(path, "rb") as f:
                position = f.seek(0, 2)
                blocks = []
                newline_count = 0
                while position and newline_count <= limit:
                    size = min(position, 64 * 1024)
                    position -= size
                    f.seek(position)
                    block = f.read(size)
                    blocks.append(block)
                    newline_count += block.count(b"\n")
                lines = b"".join(reversed(blocks)).split(b"\n")
                # The last element is empty or an unfinished append.
                lines = lines[-limit - 1:-1]
        except FileNotFoundError:
            return []
        entries: list[dict] = []
        for raw_line in lines:
            line = raw_line.strip()
            if not line:
                continue
            try:
                entry = json.loads(line)
            except Exception as exc:
                logging.warning("[monitor-relay] invalid JSON in %s: %s", path, exc)
                continue
            if isinstance(entry, dict):
                entries.append(entry)
        return entries

    def _message_ts_ms(self, message: dict) -> int:
        value = message.get("ts")
        try:
            return int(float(value))
        except (TypeError, ValueError):
            return 0

    def _build_event_message(self, entry: dict) -> dict:
        message = {
            "type": "event",
            "seq": entry.get("seq"),
            "ts": entry.get("ts"),
            "kind": entry.get("kind"),
            "exchange": entry.get("exchange"),
            "user": entry.get("user"),
            "tags": entry.get("tags", []),
            "payload": entry.get("payload", {}),
        }
        for key in ("symbol", "pside"):
            if key in entry:
                message[key] = entry[key]
        return message

    def _build_history_message(self, entry: dict) -> dict:
        message = {
            "type": "history",
            "ts": entry.get("ts"),
            "kind": entry.get("kind"),
            "stream": entry.get("stream"),
            "exchange": entry.get("exchange"),
            "user": entry.get("user"),
            "payload": entry.get("payload", {}),
        }
        for key in ("symbol", "pside", "timeframe"):
            if key in entry:
                message[key] = entry[key]
        return message

    async def _broadcast(self, key: MonitorKey, message: dict) -> None:
        subscribers = list(self._subscribers.items())
        if not subscribers:
            return
        for queue, subscription in subscribers:
            if subscription is not None and subscription != key:
                continue
            try:
                queue.put_nowait(message)
            except asyncio.QueueFull:
                self._replace_with_resync_required(queue)

    def _replace_with_resync_required(self, queue: asyncio.Queue) -> None:
        try:
            while True:
                queue.get_nowait()
        except asyncio.QueueEmpty:
            pass
        try:
            queue.put_nowait(
                {
                    "type": "resync_required",
                    "reason": "subscriber_queue_overflow",
                }
            )
        except asyncio.QueueFull:
            pass


RELAY_APP_KEY = web.AppKey("monitor_relay", MonitorRelay)
ORIGINS_APP_KEY = web.AppKey("monitor_allowed_origins", frozenset)
NOTIFY_MODE_APP_KEY = web.AppKey("monitor_notify_mode", str)
NOTIFY_STORE_APP_KEY = web.AppKey("monitor_notify_store", Optional[Path])
NOTIFY_EDIT_LOCK_APP_KEY = web.AppKey("monitor_notify_edit_lock", asyncio.Lock)

NOTIFY_MODES = ("off", "file", "web")


def _monitor_origin(value: str) -> tuple[str, str, int]:
    origin = urlsplit(value)
    if (
        value != value.strip() or any(ch in value for ch in "\r\n\t")
        or origin.scheme not in {"http", "https"} or not origin.hostname
        or origin.username is not None or origin.password is not None
        or origin.path or origin.query or origin.fragment
    ):
        raise ValueError("expected an HTTP origin with no path or credentials")
    port = origin.port
    return origin.scheme, origin.hostname, port if port is not None else (443 if origin.scheme == "https" else 80)


@web.middleware
async def _validate_monitor_host(request: web.Request, handler):
    # Also protect HTTP snapshots from DNS rebinding. Never derive trust from
    # Host or forwarded headers; compare against configured origin authorities.
    try:
        if len(request.headers.getall("Host", [])) != 1 or not any(
            _monitor_origin(f"{scheme}://{request.host}") in request.app[ORIGINS_APP_KEY]
            for scheme in ("http", "https")
        ):
            raise ValueError("unapproved host")
    except ValueError as exc:
        raise web.HTTPForbidden(text="Monitor host is not allowed") from exc
    return await handler(request)



def _relay_from_app(app: web.Application) -> MonitorRelay:
    return app[RELAY_APP_KEY]


def _resolve_request_key(relay: MonitorRelay, request: web.Request) -> MonitorKey:
    return relay.resolve_key(
        exchange=request.query.get("exchange"),
        user=request.query.get("user"),
    )


async def _handle_health(request: web.Request) -> web.Response:
    relay = _relay_from_app(request.app)
    return web.json_response(relay.build_health_payload())


async def _handle_coin_candidates(request: web.Request) -> web.Response:
    """Proxy a bounded CoinMarketCap listing without exposing its API key to browsers."""
    global _CMC_CACHE
    api_key = os.environ.get("PB_CMC_API_KEY", "").strip()
    if not api_key:
        raise web.HTTPServiceUnavailable(text="CoinMarketCap API key is not configured")
    async with _CMC_FETCH_LOCK:
        now = time.monotonic()
        if _CMC_CACHE is None or now - _CMC_CACHE[0] >= _CMC_CACHE_TTL_SECONDS:
            timeout = ClientTimeout(total=20)
            try:
                async with ClientSession(timeout=timeout) as session:
                    async with session.get(
                        "https://pro-api.coinmarketcap.com/v1/cryptocurrency/listings/latest",
                        params={"convert": "USD", "limit": "500", "sort": "market_cap"},
                        headers={"X-CMC_PRO_API_KEY": api_key},
                    ) as response:
                        if response.status != 200:
                            logging.warning("[monitor-relay] CoinMarketCap returned HTTP %s", response.status)
                            raise web.HTTPBadGateway(text="CoinMarketCap request failed")
                        payload = await response.json()
                rows = payload.get("data") if isinstance(payload, dict) else None
                if not isinstance(rows, list):
                    raise web.HTTPBadGateway(text="CoinMarketCap returned an invalid listing")
                coins = []
                for row in rows:
                    if not isinstance(row, dict) or not row.get("symbol"):
                        continue
                    quote = (row.get("quote") or {}).get("USD") or {}
                    coins.append({
                        "id": row.get("id"),
                        "symbol": str(row["symbol"]).upper(),
                        "name": str(row.get("name") or row["symbol"]),
                        "rank": row.get("cmc_rank"),
                        "price_usd": quote.get("price"),
                        "market_cap_usd": quote.get("market_cap"),
                        "volume_24h_usd": quote.get("volume_24h"),
                    })
                _CMC_CACHE = (time.monotonic(), coins)
            except web.HTTPException:
                raise
            except (ClientError, TimeoutError, ValueError, TypeError) as exc:
                logging.warning("[monitor-relay] CoinMarketCap listing unavailable: %s", type(exc).__name__)
                raise web.HTTPBadGateway(text="CoinMarketCap is temporarily unavailable") from exc
    query = request.query.get("q", "").strip().casefold()[:80]
    coins = _CMC_CACHE[1]
    if query:
        coins = [coin for coin in coins if query in coin["name"].casefold() or query in coin["symbol"].casefold()]
    response = web.json_response({"provider": "CoinMarketCap", "coins": coins, "cached": time.monotonic() - _CMC_CACHE[0] > 1})
    response.headers["Cache-Control"] = "no-store"
    return response


async def _handle_snapshot(request: web.Request) -> web.Response:
    relay = _relay_from_app(request.app)
    exchange = request.query.get("exchange")
    user = request.query.get("user")
    try:
        messages = relay.load_snapshot_messages(exchange=exchange, user=user)
    except FileNotFoundError as exc:
        raise web.HTTPNotFound(text=str(exc)) from exc
    except ValueError as exc:
        raise web.HTTPBadRequest(text=str(exc)) from exc
    except LookupError as exc:
        raise web.HTTPBadRequest(text=str(exc)) from exc
    if not messages:
        raise web.HTTPNotFound(text="no active monitor snapshots available")
    if len(messages) == 1:
        return web.json_response(messages[0])
    return web.json_response(relay.build_snapshot_bundle(messages))


async def _handle_pnl_stats(request: web.Request) -> web.Response:
    relay = _relay_from_app(request.app)
    exchange = request.query.get("exchange")
    user = request.query.get("user")
    try:
        payload = relay.build_pnl_stats(exchange=exchange, user=user)
    except FileNotFoundError as exc:
        raise web.HTTPNotFound(text=str(exc)) from exc
    except ValueError as exc:
        raise web.HTTPBadRequest(text=str(exc)) from exc
    except LookupError as exc:
        raise web.HTTPBadRequest(text=str(exc)) from exc
    return web.json_response(payload)


async def _handle_fills(request: web.Request) -> web.Response:
    relay = _relay_from_app(request.app)
    exchange = request.query.get("exchange")
    user = request.query.get("user")
    symbol = request.query.get("symbol") or None
    try:
        limit = int(request.query.get("limit", 200))
    except ValueError:
        raise web.HTTPBadRequest(text="limit must be an integer")
    try:
        payload = relay.build_fills(
            exchange=exchange, user=user, limit=limit, symbol=symbol
        )
    except FileNotFoundError as exc:
        raise web.HTTPNotFound(text=str(exc)) from exc
    except ValueError as exc:
        raise web.HTTPBadRequest(text=str(exc)) from exc
    except LookupError as exc:
        raise web.HTTPBadRequest(text=str(exc)) from exc
    response = web.json_response(payload)
    response.headers["Cache-Control"] = "no-store"
    return response


def _notify_status_payload(relay: MonitorRelay) -> dict:
    return relay.notifier.status() if relay.notifier is not None else {"enabled": False}


async def _handle_notify_settings_get(request: web.Request) -> web.Response:
    mode = request.app[NOTIFY_MODE_APP_KEY]
    store = request.app[NOTIFY_STORE_APP_KEY]
    raw: Optional[dict] = None
    error: Optional[str] = None
    if store is not None:
        raw, error = monitor_notifier.read_settings_file(store)
    configured = raw is not None
    if configured:
        try:
            monitor_notifier.MonitorNotifier.from_config(raw)
        except ValueError as exc:
            configured = False
            error = error or str(exc)
    payload = {
        "mode": mode,
        "editable": mode == "web",
        "configured": configured,
        "settings": monitor_notifier.mask_settings(raw) if configured else None,
        "error": error,
        "status": _notify_status_payload(_relay_from_app(request.app)),
    }
    response = web.json_response(payload)
    response.headers["Cache-Control"] = "no-store"
    return response


async def _handle_notify_settings_post(request: web.Request) -> web.Response:
    app = request.app
    if app[NOTIFY_MODE_APP_KEY] != "web":
        raise web.HTTPForbidden(text="Web editing of notify settings is disabled")
    if not _auth_enabled():
        raise web.HTTPServiceUnavailable(
            text="Configure monitor login before editing notify settings"
        )
    if not _same_origin_request(request):
        raise web.HTTPForbidden(text="Notify settings must be saved from this monitor origin")
    try:
        raw = await request.json()
    except json.JSONDecodeError:
        raise web.HTTPBadRequest(text="Invalid JSON body")
    if not isinstance(raw, dict):
        raise web.HTTPBadRequest(text="Settings body must be an object")
    store = app[NOTIFY_STORE_APP_KEY]
    if store is None:
        raise web.HTTPServiceUnavailable(text="Notify settings store is unavailable")
    async with app[NOTIFY_EDIT_LOCK_APP_KEY]:
        previous, _ = monitor_notifier.read_settings_file(store)
        raw = monitor_notifier.carry_over_password(raw, previous)
        try:
            notifier = monitor_notifier.MonitorNotifier.from_config(raw)
            monitor_notifier.save_settings_file(store, raw)
        except (ValueError, OSError) as exc:
            raise web.HTTPBadRequest(text=str(exc))
        await _relay_from_app(app).set_notifier(notifier)
    payload = {
        "ok": True,
        "settings": monitor_notifier.mask_settings(raw),
        "status": _notify_status_payload(_relay_from_app(app)),
    }
    response = web.json_response(payload)
    response.headers["Cache-Control"] = "no-store"
    return response


async def _handle_notify_test(request: web.Request) -> web.Response:
    app = request.app
    if app[NOTIFY_MODE_APP_KEY] == "off":
        raise web.HTTPForbidden(text="Email notifications are disabled")
    if not _auth_enabled():
        raise web.HTTPServiceUnavailable(text="Configure monitor login before sending test emails")
    if not _same_origin_request(request):
        raise web.HTTPForbidden(text="Test emails must be sent from this monitor origin")
    notifier = _relay_from_app(app).notifier
    if notifier is None:
        raise web.HTTPConflict(text="Notifications are not configured yet")
    delivered, status = await notifier.send_test()
    payload = {"ok": delivered, "status": status}
    response = web.json_response(payload)
    response.headers["Cache-Control"] = "no-store"
    return response


async def _handle_dashboard(request: web.Request) -> web.Response:
    path = DASHBOARD_STATIC_DIR / "index.html"
    if not path.exists():
        raise web.HTTPNotFound(text="dashboard index not found")
    return web.Response(text=path.read_text(encoding="utf-8"), content_type="text/html")


async def _handle_dashboard_asset(request: web.Request) -> web.Response:
    asset_name = request.match_info.get("name", "")
    asset = _DASHBOARD_ASSETS.get(asset_name)
    if asset is None:
        raise web.HTTPNotFound(text=f"dashboard asset not found: {asset_name}")
    filename, content_type = asset
    path = DASHBOARD_STATIC_DIR / filename
    if not path.exists():
        raise web.HTTPNotFound(text=f"dashboard asset not found: {asset_name}")
    return web.Response(text=path.read_text(encoding="utf-8"), content_type=content_type)


async def _handle_ws(request: web.Request) -> web.StreamResponse:
    origins = request.headers.getall("Origin", [])
    if origins:
        try:
            if len(origins) != 1 or _monitor_origin(origins[0]) not in request.app[ORIGINS_APP_KEY]:
                raise ValueError("unapproved origin")
        except ValueError as exc:
            raise web.HTTPForbidden(text="WebSocket origin is not allowed") from exc
    if not _authenticated(request):
        raise web.HTTPUnauthorized(text="Authentication required")
    relay = _relay_from_app(request.app)
    exchange = request.query.get("exchange")
    user = request.query.get("user")
    try:
        keys = relay.matching_keys(exchange=exchange, user=user)
        snapshot_messages = relay.load_snapshot_messages(exchange=exchange, user=user)
    except FileNotFoundError as exc:
        raise web.HTTPNotFound(text=str(exc)) from exc
    except ValueError as exc:
        raise web.HTTPBadRequest(text=str(exc)) from exc
    except LookupError as exc:
        raise web.HTTPBadRequest(text=str(exc)) from exc
    if not snapshot_messages:
        raise web.HTTPNotFound(text="no active monitor snapshots available")

    ws = web.WebSocketResponse(heartbeat=30.0)
    await ws.prepare(request)
    subscription = keys[0] if exchange and user else None
    queue = relay.subscribe(subscription)
    sender_finishing = False

    async def send_messages() -> None:
        nonlocal sender_finishing
        try:
            for message in snapshot_messages:
                await ws.send_json(message)
            for message in relay.load_recent_messages(subscription):
                await ws.send_json(message)
            while not ws.closed:
                await ws.send_json(await queue.get())
        finally:
            sender_finishing = True
            await ws.close()

    sender = asyncio.create_task(send_messages())
    try:
        # Keep receive in the request task so aiohttp can service PING, PONG
        # and CLOSE frames even when the outbound queue is empty.
        # A separate watchdog preserves the per-connection auth recheck.
        async def auth_watchdog() -> None:
            while not ws.closed:
                await asyncio.sleep(_WS_AUTH_RECHECK_SECONDS)
                if not _authenticated(request):
                    await ws.close()
                    return

        watchdog = asyncio.create_task(auth_watchdog())
        try:
            async for _ in ws:
                pass
            if sender_finishing:
                await sender
        finally:
            watchdog.cancel()
            await asyncio.gather(watchdog, return_exceptions=True)
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        scope = (
            f"{subscription[0]}/{subscription[1]}"
            if subscription is not None
            else "all-bots"
        )
        logging.info("[monitor-relay] websocket closed for %s: %s", scope, exc)
    finally:
        relay.unsubscribe(queue)
        sender.cancel()
        await asyncio.gather(sender, return_exceptions=True)
        await ws.close()
    return ws


async def _on_startup(app: web.Application) -> None:
    await _relay_from_app(app).start()


async def _on_cleanup(app: web.Application) -> None:
    await _relay_from_app(app).stop()


def create_monitor_relay_app(
    *,
    monitor_root: str = "monitor",
    poll_interval_ms: int = 250,
    subscriber_queue_size: int = 1000,
    ws_replay_limit: int = 50,
    allowed_origins: list[str] | None = None,
    fill_cache_root: str = "caches/fill_events",
    pnl_stats_ttl_ms: int = 10000,
    notify_config_path: Optional[str] = None,
    notify_mode: Optional[str] = None,
) -> web.Application:
    if notify_mode is None:
        notify_mode = "file" if notify_config_path else "off"
    if notify_mode not in NOTIFY_MODES:
        raise ValueError(f"notify mode must be one of {NOTIFY_MODES}, got {notify_mode!r}")
    notifier: Optional[monitor_notifier.MonitorNotifier] = None
    notify_store: Optional[Path] = None
    if notify_mode in {"file", "web"}:
        if not notify_config_path:
            raise ValueError(f"--notify-config is required when notify mode is {notify_mode!r}")
        notify_store = Path(notify_config_path).expanduser()
        if notify_mode == "file":
            # A configured-but-broken notify file must fail loudly at startup.
            notifier = monitor_notifier.load_notifier_config(notify_store)
        else:
            # Web mode keeps the panel usable: a broken store starts unconfigured
            # and surfaces the error through GET /notify/settings.
            try:
                if notify_store.is_file():
                    notifier = monitor_notifier.load_notifier_config(notify_store)
            except ValueError as exc:
                logging.warning(
                    "[monitor-relay] notify store unusable, starting unconfigured: %s", exc
                )
                notifier = None
    relay = MonitorRelay(
        monitor_root=monitor_root,
        poll_interval_ms=poll_interval_ms,
        subscriber_queue_size=subscriber_queue_size,
        ws_replay_limit=ws_replay_limit,
        fill_cache_root=fill_cache_root,
        pnl_stats_ttl_ms=pnl_stats_ttl_ms,
        notifier=notifier,
    )
    if allowed_origins is None:
        allowed_origins = ["http://127.0.0.1:8765", "http://localhost:8765", "http://[::1]:8765"]
    origins = frozenset(_monitor_origin(origin) for origin in allowed_origins)
    if not origins:
        raise ValueError("at least one monitor origin must be allowed")
    app = web.Application(middlewares=[auth_middleware, _validate_monitor_host])
    app[ORIGINS_APP_KEY] = origins
    app[AUTH_ORIGINS_KEY] = origins
    app[RELAY_APP_KEY] = relay
    monitor_branding.apply_branding(app)
    app[NOTIFY_MODE_APP_KEY] = notify_mode
    app[NOTIFY_STORE_APP_KEY] = notify_store
    app[NOTIFY_EDIT_LOCK_APP_KEY] = asyncio.Lock()
    app.router.add_get("/health", _handle_health)
    app.router.add_get("/branding", monitor_branding.branding_handler)
    app.router.add_get("/coin-candidates", _handle_coin_candidates)
    app.router.add_get("/containers", _list_containers)
    app.router.add_post("/containers/{service}/{action}", _operate_container)
    app.router.add_get("/auth/status", _auth_status)
    app.router.add_post("/auth/login", _auth_login)
    app.router.add_post("/auth/logout", _auth_logout)
    app.router.add_get("/snapshot", _handle_snapshot)
    app.router.add_get("/pnl_stats", _handle_pnl_stats)
    app.router.add_get("/fills", _handle_fills)
    app.router.add_get("/notify/settings", _handle_notify_settings_get)
    app.router.add_post("/notify/settings", _handle_notify_settings_post)
    app.router.add_post("/notify/test", _handle_notify_test)
    app.router.add_get("/dashboard", _handle_dashboard)
    app.router.add_get("/dashboard/assets/{name}", _handle_dashboard_asset)
    app.router.add_get("/ws", _handle_ws)
    app.on_startup.append(_on_startup)
    app.on_cleanup.append(_on_cleanup)
    return app
