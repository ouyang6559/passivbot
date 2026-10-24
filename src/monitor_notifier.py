"""Observability-only email notifications for the monitor relay.

Evaluates each bot's monitor snapshot against operator-configured rules and sends
email alerts. This module is part of the relay: it must never affect bot runtime
behavior or trading decisions, its state is RAM-only and rebuilt from live
snapshots after a relay restart, and every sending failure stays contained in
the relay process as a logged, counted event.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import smtplib
import time
from collections import deque
from dataclasses import dataclass, field
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Callable, Optional


LOG_PREFIX = "[monitor-notifier]"

PROTECTIVE_ACTIONS = frozenset({"panic", "halted"})
KNOWN_RULE_NAMES = frozenset({"price_change", "upnl_change", "stop_loss"})
_SECURITY_MODES = frozenset({"ssl", "starttls", "none"})
_PRICE_DIRECTIONS = frozenset({"both", "up", "down"})
_UPNL_DIRECTIONS = frozenset({"both", "gain", "drop"})
_PRICE_SAMPLE_DEDUPE_MS = 10_000
_COOLDOWN_PRUNE_MS = 24 * 60 * 60 * 1000


@dataclass
class SmtpConfig:
    host: str
    port: int
    username: str
    password: str
    sender: str
    security: str
    timeout_seconds: float


@dataclass
class PriceChangeRule:
    pct: float
    window_ms: int
    cooldown_ms: int
    direction: str


@dataclass
class UpnlChangeRule:
    quote: float
    cooldown_ms: int
    direction: str


@dataclass
class StopLossRule:
    cooldown_ms: int


@dataclass
class NotificationDraft:
    rule: str
    exchange: str
    user: str
    subject: str
    body: str


@dataclass
class _PriceTracker:
    samples: deque = field(default_factory=deque)  # (ts_ms, price)


@dataclass
class _UpnlBaseline:
    size: float
    upnl: float


def _require_number(value: Any, *, label: str, minimum: float, maximum: float = float("inf")) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} must be a number, got {value!r}") from exc
    if not minimum <= number <= maximum:
        raise ValueError(f"{label} must be within [{minimum}, {maximum}], got {number}")
    return number


def _require_str(value: Any, *, label: str, allowed: Optional[frozenset] = None) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{label} must be a non-empty string")
    value = value.strip()
    if allowed is not None and value not in allowed:
        raise ValueError(f"{label} must be one of {sorted(allowed)}, got {value!r}")
    return value


def _require_positive_int(value: Any, *, label: str) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} must be an integer, got {value!r}") from exc
    if number <= 0:
        raise ValueError(f"{label} must be positive, got {number}")
    return number


def _parse_smtp_config(raw: Any) -> SmtpConfig:
    if not isinstance(raw, dict):
        raise ValueError("notify config: 'smtp' must be an object")
    unknown_keys = set(raw) - {
        "host", "port", "username", "password", "password_env", "sender", "security", "timeout_seconds",
    }
    if unknown_keys:
        raise ValueError(f"notify config: unknown smtp keys {sorted(unknown_keys)}")
    host = _require_str(raw.get("host"), label="smtp.host")
    port = raw.get("port", 587)
    port = _require_positive_int(port, label="smtp.port")
    if port > 65535:
        raise ValueError(f"smtp.port must be within [1, 65535], got {port}")
    username = raw.get("username", "")
    if username is None:
        username = ""
    if not isinstance(username, str):
        raise ValueError("smtp.username must be a string")
    password_env = raw.get("password_env", "")
    if password_env is not None and not isinstance(password_env, str):
        raise ValueError("smtp.password_env must be a string")
    if password_env:
        password = os.environ.get(password_env, "")
        if not password:
            raise ValueError(f"smtp.password_env {password_env!r} is set but the variable is empty")
    else:
        password = raw.get("password", "")
    if password is None:
        password = ""
    if not isinstance(password, str):
        raise ValueError("smtp.password must be a string")
    if username and not password:
        raise ValueError("smtp.password (or smtp.password_env) is required when smtp.username is set")
    sender = raw.get("sender") or username or f"passivbot-monitor@{host}"
    sender = _require_str(sender, label="smtp.sender")
    security = raw.get("security")
    if security is None:
        security = "ssl" if port == 465 else "starttls"
    security = _require_str(security, label="smtp.security", allowed=_SECURITY_MODES)
    timeout_seconds = _require_number(
        raw.get("timeout_seconds", 20.0), label="smtp.timeout_seconds", minimum=1.0, maximum=120.0
    )
    return SmtpConfig(
        host=host,
        port=port,
        username=username,
        password=password,
        sender=sender,
        security=security,
        timeout_seconds=timeout_seconds,
    )


def _minutes_to_ms(raw: Any, *, label: str, minimum_minutes: float = 0.0) -> int:
    return int(_require_number(raw, label=label, minimum=minimum_minutes) * 60_000.0)


def _parse_price_change_rule(raw: Any) -> PriceChangeRule:
    if not isinstance(raw, dict):
        raise ValueError("notify config: rules.price_change must be an object")
    unknown_keys = set(raw) - {"pct", "window_minutes", "cooldown_minutes", "direction"}
    if unknown_keys:
        raise ValueError(f"notify config: unknown price_change keys {sorted(unknown_keys)}")
    return PriceChangeRule(
        pct=_require_number(raw.get("pct"), label="price_change.pct", minimum=0.000001),
        window_ms=_minutes_to_ms(
            raw.get("window_minutes", 30), label="price_change.window_minutes", minimum_minutes=0.000001
        ),
        cooldown_ms=_minutes_to_ms(raw.get("cooldown_minutes", 60), label="price_change.cooldown_minutes"),
        direction=_require_str(
            raw.get("direction", "both"), label="price_change.direction", allowed=_PRICE_DIRECTIONS
        ),
    )


def _parse_upnl_change_rule(raw: Any) -> UpnlChangeRule:
    if not isinstance(raw, dict):
        raise ValueError("notify config: rules.upnl_change must be an object")
    unknown_keys = set(raw) - {"quote", "cooldown_minutes", "direction"}
    if unknown_keys:
        raise ValueError(f"notify config: unknown upnl_change keys {sorted(unknown_keys)}")
    return UpnlChangeRule(
        quote=_require_number(raw.get("quote"), label="upnl_change.quote", minimum=0.000001),
        cooldown_ms=_minutes_to_ms(raw.get("cooldown_minutes", 120), label="upnl_change.cooldown_minutes"),
        direction=_require_str(
            raw.get("direction", "gain"), label="upnl_change.direction", allowed=_UPNL_DIRECTIONS
        ),
    )


def _parse_stop_loss_rule(raw: Any) -> StopLossRule:
    if not isinstance(raw, dict):
        raise ValueError("notify config: rules.stop_loss must be an object")
    unknown_keys = set(raw) - {"cooldown_minutes"}
    if unknown_keys:
        raise ValueError(f"notify config: unknown stop_loss keys {sorted(unknown_keys)}")
    return StopLossRule(
        cooldown_ms=_minutes_to_ms(raw.get("cooldown_minutes", 30), label="stop_loss.cooldown_minutes"),
    )


class MonitorNotifier:
    """Rule engine plus queued SMTP dispatch; observability-only."""

    def __init__(
        self,
        *,
        smtp: SmtpConfig,
        recipients: list[str],
        price_change: Optional[PriceChangeRule] = None,
        upnl_change: Optional[UpnlChangeRule] = None,
        stop_loss: Optional[StopLossRule] = None,
        max_emails_per_hour: int = 30,
        send_func: Optional[Callable[[EmailMessage], None]] = None,
    ) -> None:
        self.smtp = smtp
        self.recipients = list(recipients)
        self.price_change = price_change
        self.upnl_change = upnl_change
        self.stop_loss = stop_loss
        self.max_emails_per_hour = max(1, int(max_emails_per_hour))
        self._send_func = send_func
        self._price_trackers: dict[tuple, _PriceTracker] = {}
        self._upnl_baselines: dict[tuple, _UpnlBaseline] = {}
        self._hsl_actions: dict[tuple, dict[tuple, str]] = {}
        self._cooldowns: dict[tuple, int] = {}
        self._send_times_ms: deque = deque()
        self._tasks: set[asyncio.Task] = set()
        self._send_lock = asyncio.Lock()
        self._sent_total = 0
        self._failed_total = 0
        self._throttled_total = 0
        self._rate_limited_total = 0
        self._last_sent_ts_ms = 0

    @classmethod
    def from_config(cls, raw: dict, **kwargs: Any) -> "MonitorNotifier":
        if not isinstance(raw, dict):
            raise ValueError("notify config: top level must be an object")
        unknown_keys = set(raw) - {"smtp", "recipients", "max_emails_per_hour", "rules"}
        if unknown_keys:
            raise ValueError(f"notify config: unknown top-level keys {sorted(unknown_keys)}")
        smtp = _parse_smtp_config(raw.get("smtp"))
        recipients_raw = raw.get("recipients")
        if not isinstance(recipients_raw, list) or not recipients_raw:
            raise ValueError("notify config: 'recipients' must be a non-empty list")
        recipients = [_require_str(item, label="recipients entry") for item in recipients_raw]
        rules_raw = raw.get("rules", {})
        if not isinstance(rules_raw, dict):
            raise ValueError("notify config: 'rules' must be an object")
        unknown_rules = set(rules_raw) - KNOWN_RULE_NAMES
        if unknown_rules:
            raise ValueError(f"notify config: unknown rules {sorted(unknown_rules)}")
        max_emails_per_hour = _require_positive_int(
            raw.get("max_emails_per_hour", 30), label="max_emails_per_hour"
        )
        return cls(
            smtp=smtp,
            recipients=recipients,
            price_change=(
                _parse_price_change_rule(rules_raw["price_change"]) if "price_change" in rules_raw else None
            ),
            upnl_change=(
                _parse_upnl_change_rule(rules_raw["upnl_change"]) if "upnl_change" in rules_raw else None
            ),
            stop_loss=_parse_stop_loss_rule(rules_raw["stop_loss"]) if "stop_loss" in rules_raw else None,
            max_emails_per_hour=max_emails_per_hour,
            **kwargs,
        )

    # -- rule evaluation ---------------------------------------------------

    def evaluate(self, key: tuple[str, str], snapshot: dict, *, now_ms: int) -> list[NotificationDraft]:
        drafts: list[NotificationDraft] = []
        exchange, user = key
        snapshot_ts_ms = self._snapshot_ts_ms(snapshot, now_ms=now_ms)
        if self.price_change is not None:
            drafts.extend(
                self._evaluate_price_change(exchange, user, snapshot, snapshot_ts_ms=snapshot_ts_ms, now_ms=now_ms)
            )
        if self.upnl_change is not None:
            drafts.extend(
                self._evaluate_upnl_change(exchange, user, snapshot, now_ms=now_ms)
            )
        if self.stop_loss is not None:
            drafts.extend(self._evaluate_stop_loss(exchange, user, snapshot, now_ms=now_ms))
        return drafts

    def _evaluate_price_change(
        self,
        exchange: str,
        user: str,
        snapshot: dict,
        *,
        snapshot_ts_ms: int,
        now_ms: int,
    ) -> list[NotificationDraft]:
        rule = self.price_change
        assert rule is not None
        drafts: list[NotificationDraft] = []
        market = snapshot.get("market")
        if not isinstance(market, dict):
            return drafts
        window_start_ms = snapshot_ts_ms - rule.window_ms
        for symbol, entry in sorted(market.items()):
            price = entry.get("last_price") if isinstance(entry, dict) else None
            try:
                price = float(price)
            except (TypeError, ValueError):
                continue
            if not price > 0 or price == float("inf"):
                continue
            tracker = self._price_trackers.setdefault((exchange, user, symbol), _PriceTracker())
            samples = tracker.samples
            if samples:
                last_ts_ms, last_price = samples[-1]
                if last_price == price and snapshot_ts_ms - last_ts_ms < _PRICE_SAMPLE_DEDUPE_MS:
                    continue
            samples.append((snapshot_ts_ms, price))
            while samples and samples[0][0] < window_start_ms:
                samples.popleft()
            if len(samples) < 2:
                continue
            prices = [sample_price for _, sample_price in samples]
            low, high = min(prices), max(prices)
            current = prices[-1]
            rise_pct = (current - low) / low * 100.0
            fall_pct = (high - current) / high * 100.0
            direction = None
            move_pct = 0.0
            if rule.direction in {"both", "up"} and rise_pct >= rule.pct:
                direction, move_pct = "up", rise_pct
            if rule.direction in {"both", "down"} and fall_pct >= rule.pct and fall_pct > move_pct:
                direction, move_pct = "down", fall_pct
            if direction is None:
                continue
            if not self._cooldown_ready("price_change", exchange, user, symbol, now_ms=now_ms):
                continue
            self._mark_cooldown("price_change", exchange, user, symbol, now_ms=now_ms)
            span_minutes = max(0.0, (snapshot_ts_ms - samples[0][0]) / 60_000.0)
            drafts.append(
                NotificationDraft(
                    rule="price_change",
                    exchange=exchange,
                    user=user,
                    subject=f"[passivbot] {exchange}/{user} {symbol} price {'+' if direction == 'up' else '-'}{move_pct:.2f}% in {span_minutes:.1f}m",
                    body=(
                        f"Rule: price_change (threshold {rule.pct:g}% within {rule.window_ms / 60000.0:g}m)\n"
                        f"Account: {exchange}/{user}\n"
                        f"Symbol: {symbol}\n"
                        f"Direction: {direction}\n"
                        f"Move: {move_pct:.2f}% over {span_minutes:.1f}m\n"
                        f"Window low: {low}\n"
                        f"Window high: {high}\n"
                        f"Current: {current}\n"
                        f"Time (UTC): {self._format_utc(snapshot_ts_ms)}\n"
                    ),
                )
            )
        return drafts

    def _evaluate_upnl_change(
        self,
        exchange: str,
        user: str,
        snapshot: dict,
        *,
        now_ms: int,
    ) -> list[NotificationDraft]:
        rule = self.upnl_change
        assert rule is not None
        drafts: list[NotificationDraft] = []
        positions = snapshot.get("positions")
        if not isinstance(positions, dict):
            return drafts
        seen: set[tuple] = set()
        for symbol, entry in positions.items():
            if not isinstance(entry, dict):
                continue
            for pside in ("long", "short"):
                side_state = entry.get(pside)
                if not isinstance(side_state, dict):
                    continue
                identity = (exchange, user, symbol, pside)
                seen.add(identity)
                try:
                    size = float(side_state.get("size"))
                    upnl = float(side_state.get("upnl"))
                except (TypeError, ValueError):
                    self._upnl_baselines.pop(identity, None)
                    continue
                if size == 0.0:
                    self._upnl_baselines.pop(identity, None)
                    continue
                baseline = self._upnl_baselines.get(identity)
                if baseline is None or baseline.size != size:
                    self._upnl_baselines[identity] = _UpnlBaseline(size=size, upnl=upnl)
                    continue
                delta = upnl - baseline.upnl
                is_gain = delta >= rule.quote
                is_drop = -delta >= rule.quote
                if not (is_gain or is_drop):
                    continue
                if rule.direction == "gain" and not is_gain:
                    continue
                if rule.direction == "drop" and not is_drop:
                    continue
                if not self._cooldown_ready("upnl_change", exchange, user, f"{symbol}:{pside}", now_ms=now_ms):
                    continue
                self._mark_cooldown("upnl_change", exchange, user, f"{symbol}:{pside}", now_ms=now_ms)
                self._upnl_baselines[identity] = _UpnlBaseline(size=size, upnl=upnl)
                drafts.append(
                    NotificationDraft(
                        rule="upnl_change",
                        exchange=exchange,
                        user=user,
                        subject=f"[passivbot] {exchange}/{user} {symbol} {pside} upnl {'+' if is_gain else '-'}{abs(delta):.4g}",
                        body=(
                            f"Rule: upnl_change (threshold {rule.quote:g} quote units, direction {rule.direction})\n"
                            f"Account: {exchange}/{user}\n"
                            f"Symbol: {symbol} ({pside})\n"
                            f"Unrealized PnL change: {delta:+.4g} (baseline {baseline.upnl:.4g} -> {upnl:.4g})\n"
                            f"Position size: {size}\n"
                            f"Time (UTC): {self._format_utc(now_ms)}\n"
                        ),
                    )
                )
        for stale_identity in [identity for identity in self._upnl_baselines if identity not in seen]:
            self._upnl_baselines.pop(stale_identity, None)
        return drafts

    def _evaluate_stop_loss(
        self,
        exchange: str,
        user: str,
        snapshot: dict,
        *,
        now_ms: int,
    ) -> list[NotificationDraft]:
        rule = self.stop_loss
        assert rule is not None
        drafts: list[NotificationDraft] = []
        hsl = snapshot.get("hsl")
        if not isinstance(hsl, dict):
            return drafts
        scopes = hsl.get("scopes")
        if not isinstance(scopes, list):
            return drafts
        current: dict[tuple, str] = {}
        for scope in scopes:
            if not isinstance(scope, dict):
                continue
            action = scope.get("action")
            if not isinstance(action, str) or not action:
                continue
            symbol = scope.get("symbol") if isinstance(scope.get("symbol"), str) else None
            pside = scope.get("pside") if isinstance(scope.get("pside"), str) else None
            identity = (symbol or "account", pside or "")
            current[identity] = action
        key = (exchange, user)
        previous = self._hsl_actions.get(key)
        self._hsl_actions[key] = current
        if previous is None:
            # First observation after (re)start is a baseline, not a transition.
            return drafts
        entered = sorted(
            identity
            for identity, action in current.items()
            if action in PROTECTIVE_ACTIONS and previous.get(identity) not in PROTECTIVE_ACTIONS
        )
        was_protective = any(action in PROTECTIVE_ACTIONS for action in previous.values())
        is_protective = any(action in PROTECTIVE_ACTIONS for action in current.values())
        if not entered and not (was_protective and current and not is_protective):
            return drafts
        recovering = not entered
        if not self._cooldown_ready("stop_loss", exchange, user, "hsl", now_ms=now_ms):
            return drafts
        self._mark_cooldown("stop_loss", exchange, user, "hsl", now_ms=now_ms)
        if recovering:
            subject = f"[passivbot] {exchange}/{user} HSL protective actions cleared"
            body_head = "All HSL scopes returned to normal actions."
        else:
            actions = {identity: current[identity] for identity in entered}
            subject = f"[passivbot] {exchange}/{user} stop-loss protective action engaged"
            body_head = "HSL scopes entered protective actions: " + ", ".join(
                f"{symbol}/{pside or 'account'}={action}" for (symbol, pside), action in sorted(actions.items())
            )
        drafts.append(
            NotificationDraft(
                rule="stop_loss",
                exchange=exchange,
                user=user,
                subject=subject,
                body=(
                    f"{body_head}\n"
                    f"Account: {exchange}/{user}\n"
                    f"HSL tier: {hsl.get('tier')}\n"
                    f"Action counts: {hsl.get('action_counts')}\n"
                    f"Time (UTC): {self._format_utc(now_ms)}\n"
                ),
            )
        )
        return drafts

    # -- cooldowns ----------------------------------------------------------

    def _cooldown_ready(self, rule: str, exchange: str, user: str, scope: str, *, now_ms: int) -> bool:
        rule_cfg = {
            "price_change": self.price_change,
            "upnl_change": self.upnl_change,
            "stop_loss": self.stop_loss,
        }[rule]
        cooldown_ms = rule_cfg.cooldown_ms if rule_cfg is not None else 0
        identity = (rule, exchange, user, scope)
        last_ms = self._cooldowns.get(identity)
        if last_ms is not None and cooldown_ms > 0 and now_ms - last_ms < cooldown_ms:
            self._throttled_total += 1
            return False
        return True

    def _mark_cooldown(self, rule: str, exchange: str, user: str, scope: str, *, now_ms: int) -> None:
        if len(self._cooldowns) > 4096:
            for identity, ts_ms in [
                identity for identity, ts_ms in self._cooldowns.items()
                if now_ms - ts_ms > _COOLDOWN_PRUNE_MS
            ]:
                self._cooldowns.pop(identity, None)
        self._cooldowns[(rule, exchange, user, scope)] = now_ms

    # -- dispatch -----------------------------------------------------------

    async def dispatch(self, drafts: list[NotificationDraft], *, now_ms: Optional[int] = None) -> None:
        for draft in drafts:
            task = asyncio.create_task(self._send_draft(draft, now_ms=now_ms))
            self._tasks.add(task)
            task.add_done_callback(self._tasks.discard)

    async def _send_draft(self, draft: NotificationDraft, *, now_ms: Optional[int] = None) -> None:
        now_ms = int(time.time() * 1000.0) if now_ms is None else int(now_ms)
        async with self._send_lock:
            while self._send_times_ms and now_ms - self._send_times_ms[0] > 3_600_000:
                self._send_times_ms.popleft()
            if len(self._send_times_ms) >= self.max_emails_per_hour:
                self._rate_limited_total += 1
                logging.warning(
                    "%s dropped %s alert for %s/%s: hourly cap %d reached",
                    LOG_PREFIX, draft.rule, draft.exchange, draft.user, self.max_emails_per_hour,
                )
                return
            message = EmailMessage()
            message["From"] = self.smtp.sender
            message["To"] = ", ".join(self.recipients)
            message["Subject"] = draft.subject
            message.set_content(draft.body)
            try:
                await asyncio.to_thread(self._send_sync, message)
            except Exception as exc:
                self._failed_total += 1
                logging.warning(
                    "%s failed to send %s alert for %s/%s: %s",
                    LOG_PREFIX, draft.rule, draft.exchange, draft.user, exc,
                )
                return
            self._sent_total += 1
            self._last_sent_ts_ms = now_ms
            self._send_times_ms.append(now_ms)

    def _send_sync(self, message: EmailMessage) -> None:
        if self._send_func is not None:
            self._send_func(message)
            return
        smtp = self.smtp
        if smtp.security == "ssl":
            client: smtplib.SMTP = smtplib.SMTP_SSL(smtp.host, smtp.port, timeout=smtp.timeout_seconds)
        else:
            client = smtplib.SMTP(smtp.host, smtp.port, timeout=smtp.timeout_seconds)
        try:
            if smtp.security == "starttls":
                client.starttls()
            if smtp.username:
                client.login(smtp.username, smtp.password)
            client.send_message(message)
        finally:
            try:
                client.quit()
            except Exception:
                pass

    async def flush(self) -> None:
        tasks = list(self._tasks)
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def send_test(self) -> tuple[bool, dict]:
        """Send one test email synchronously; returns (delivered, status)."""
        draft = NotificationDraft(
            rule="test",
            exchange="monitor",
            user="relay",
            subject="[passivbot] monitor test email",
            body=(
                "This is a test email from the Passivbot monitor relay.\n"
                "If you received it, email notifications are working.\n"
                f"Time (UTC): {self._format_utc(int(time.time() * 1000.0))}\n"
            ),
        )
        sent_before = self._sent_total
        failed_before = self._failed_total
        await self._send_draft(draft)
        delivered = self._sent_total > sent_before and self._failed_total == failed_before
        return delivered, self.status()

    # -- helpers -------------------------------------------------------------

    @staticmethod
    def _snapshot_ts_ms(snapshot: dict, *, now_ms: int) -> int:
        meta = snapshot.get("meta")
        if isinstance(meta, dict):
            try:
                ts_ms = int(float(meta.get("snapshot_ts_ms", 0) or 0))
            except (TypeError, ValueError):
                ts_ms = 0
            if ts_ms > 0:
                return ts_ms
        return now_ms

    @staticmethod
    def _format_utc(ts_ms: int) -> str:
        seconds = ts_ms / 1000.0
        return time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime(seconds))

    def status(self) -> dict:
        return {
            "enabled": True,
            "rules": {
                name: rule_cfg is not None
                for name, rule_cfg in (
                    ("price_change", self.price_change),
                    ("upnl_change", self.upnl_change),
                    ("stop_loss", self.stop_loss),
                )
            },
            "recipients": len(self.recipients),
            "max_emails_per_hour": self.max_emails_per_hour,
            "sent_total": self._sent_total,
            "failed_total": self._failed_total,
            "throttled_total": self._throttled_total,
            "rate_limited_total": self._rate_limited_total,
            "last_sent_ts_ms": self._last_sent_ts_ms or None,
        }


def load_notifier_config(path: Path) -> MonitorNotifier:
    """Load and validate a notify config file; any problem is fatal for the caller."""
    if not path.is_file():
        raise ValueError(f"notify config file not found: {path}")
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise ValueError(f"notify config file {path} is not valid JSON: {exc}") from exc
    return MonitorNotifier.from_config(raw)


def read_settings_file(path: Path) -> tuple[Optional[dict], Optional[str]]:
    """Best-effort raw read for the settings surface: returns (config, error)."""
    if not path.is_file():
        return None, None
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        return None, f"settings file is not valid JSON: {exc}"
    if not isinstance(raw, dict):
        return None, "settings file top level must be an object"
    return raw, None


def mask_settings(raw: dict) -> dict:
    """Deep-copied settings for the dashboard; the SMTP password never leaves the server."""
    masked = json.loads(json.dumps(raw))
    smtp = masked.get("smtp")
    if isinstance(smtp, dict):
        password = smtp.pop("password", "")
        smtp["password_set"] = bool(password)
    return masked


def carry_over_password(new_raw: dict, previous_raw: Optional[dict]) -> dict:
    """An empty password in a web save keeps the previously stored credential."""
    smtp = new_raw.get("smtp")
    if not isinstance(smtp, dict) or smtp.get("username") is None or smtp.get("username") == "":
        return new_raw
    has_password = isinstance(smtp.get("password"), str) and smtp.get("password") != ""
    has_env = isinstance(smtp.get("password_env"), str) and smtp.get("password_env") != ""
    if has_password or has_env:
        return new_raw
    previous_smtp = previous_raw.get("smtp") if isinstance(previous_raw, dict) else None
    if isinstance(previous_smtp, dict):
        for key in ("password", "password_env"):
            value = previous_smtp.get(key)
            if isinstance(value, str) and value:
                smtp[key] = value
                break
    return new_raw


def save_settings_file(path: Path, raw: dict) -> None:
    """Validate-then-atomically-write the settings store with owner-only permissions."""
    MonitorNotifier.from_config(raw)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_name(path.name + ".tmp")
    tmp_path.write_text(json.dumps(raw, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    os.chmod(tmp_path, 0o600)
    os.replace(tmp_path, path)
