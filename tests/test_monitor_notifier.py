import json

import pytest
from aiohttp.test_utils import make_mocked_request

import monitor_notifier
from monitor_notifier import MonitorNotifier, load_notifier_config
from monitor_relay import (
    NOTIFY_MODE_APP_KEY,
    MonitorRelay,
    _handle_notify_settings_get,
    _handle_notify_settings_post,
    _handle_notify_test,
    create_monitor_relay_app,
)


SYMBOL = "BTC/USDT:USDT"


def _minimal_config(rules=None):
    config = {
        "smtp": {"host": "smtp.example.com", "port": 465},
        "recipients": ["operator@example.com"],
    }
    if rules is not None:
        config["rules"] = rules
    return config


def _snapshot(*, ts_ms, seq, prices=None, positions=None, hsl_scopes=None, hsl_tier=None):
    snapshot = {
        "meta": {"exchange": "bybit", "user": "user01", "seq": seq, "snapshot_ts_ms": ts_ms},
        "schema_version": 1,
    }
    if prices is not None:
        snapshot["market"] = {
            symbol: {"last_price": price} for symbol, price in prices.items()
        }
    if positions is not None:
        snapshot["positions"] = positions
    if hsl_scopes is not None:
        snapshot["hsl"] = {
            "tier": hsl_tier,
            "scopes": hsl_scopes,
            "action_counts": {},
        }
    return snapshot


def _position(pside, size, upnl):
    return {pside: {"size": size, "upnl": upnl}}


# -- config loading ----------------------------------------------------------


@pytest.mark.parametrize(
    "mutation, match",
    [
        ({"smtp": {"port": 465}}, "smtp.host"),
        ({"smtp": {"host": "smtp.example.com", "port": 0}}, "smtp.port"),
        ({"smtp": {"host": "smtp.example.com", "port": 99999}}, "smtp.port"),
        ({"smtp": {"host": "smtp.example.com", "port": 465, "security": "bad"}}, "smtp.security"),
        ({"smtp": {"host": "smtp.example.com", "port": 465, "username": "u"}}, "smtp.password"),
        ({"recipients": []}, "recipients"),
        ({"recipients": [""]}, "recipients entry"),
        ({"recipients": "a@example.com"}, "recipients"),
        ({"rules": {"unknown_rule": {}}}, "unknown rules"),
        ({"rules": {"price_change": {"pct": 0}}}, "price_change.pct"),
        ({"rules": {"price_change": {"pct": 1.0, "typo_minutes": 5}}}, "unknown price_change keys"),
        ({"rules": {"upnl_change": {"quote": -1}}}, "upnl_change.quote"),
        ({"rules": {"stop_loss": {"cooldown_minutes": "x"}}}, "stop_loss.cooldown_minutes"),
        ({"extra_key": 1}, "unknown top-level keys"),
    ],
)
def test_config_validation_rejects_invalid_entries(mutation, match):
    config = _minimal_config()
    config.update(mutation)
    if "smtp" in mutation:
        config["smtp"] = mutation["smtp"]
    with pytest.raises(ValueError, match=match):
        MonitorNotifier.from_config(config)


def test_config_defaults_rules_disabled_without_rules_section():
    notifier = MonitorNotifier.from_config(_minimal_config())
    assert notifier.price_change is None
    assert notifier.upnl_change is None
    assert notifier.stop_loss is None
    assert notifier.smtp.security == "ssl"  # inferred from port 465
    assert notifier.smtp.password == ""


def test_config_password_env_resolution(monkeypatch):
    config = _minimal_config()
    config["smtp"] = {
        "host": "smtp.example.com",
        "port": 587,
        "username": "bot@example.com",
        "password_env": "PB_TEST_SMTP_PASSWORD",
    }
    monkeypatch.delenv("PB_TEST_SMTP_PASSWORD", raising=False)
    with pytest.raises(ValueError, match="PB_TEST_SMTP_PASSWORD"):
        MonitorNotifier.from_config(config)
    monkeypatch.setenv("PB_TEST_SMTP_PASSWORD", "secret")
    notifier = MonitorNotifier.from_config(config)
    assert notifier.smtp.password == "secret"
    assert notifier.smtp.security == "starttls"  # inferred from port 587


def test_load_notifier_config_file(tmp_path):
    missing = tmp_path / "nope.json"
    with pytest.raises(ValueError, match="not found"):
        load_notifier_config(missing)
    broken = tmp_path / "broken.json"
    broken.write_text("{not json", encoding="utf-8")
    with pytest.raises(ValueError, match="not valid JSON"):
        load_notifier_config(broken)
    valid = tmp_path / "notify.json"
    valid.write_text(json.dumps(_minimal_config({"stop_loss": {}})), encoding="utf-8")
    notifier = load_notifier_config(valid)
    assert notifier.stop_loss is not None


# -- price_change rule -------------------------------------------------------


def _price_notifier(**rule):
    merged = {"pct": 5.0, "window_minutes": 60, "cooldown_minutes": 60}
    merged.update(rule)
    return MonitorNotifier.from_config(_minimal_config({"price_change": merged}))


def test_price_change_triggers_on_rise_and_respects_cooldown():
    notifier = _price_notifier()
    key = ("bybit", "user01")
    drafts = notifier.evaluate(key, _snapshot(ts_ms=0, seq=1, prices={SYMBOL: 100.0}), now_ms=0)
    assert drafts == []
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=5 * 60_000, seq=2, prices={SYMBOL: 106.0}), now_ms=5 * 60_000
    )
    assert len(drafts) == 1
    assert drafts[0].rule == "price_change"
    assert "+6.00%" in drafts[0].subject
    # Same breach inside the cooldown stays silent.
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=10 * 60_000, seq=3, prices={SYMBOL: 110.0}), now_ms=10 * 60_000
    )
    assert drafts == []
    # After the cooldown a fresh breach alerts again.
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=70 * 60_000, seq=4, prices={SYMBOL: 200.0}), now_ms=70 * 60_000
    )
    assert len(drafts) == 1


def test_price_change_direction_filter_blocks_falls():
    notifier = _price_notifier(direction="up")
    key = ("bybit", "user01")
    notifier.evaluate(key, _snapshot(ts_ms=0, seq=1, prices={SYMBOL: 100.0}), now_ms=0)
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=5 * 60_000, seq=2, prices={SYMBOL: 90.0}), now_ms=5 * 60_000
    )
    assert drafts == []


def test_price_change_ignores_unusable_prices():
    notifier = _price_notifier(cooldown_minutes=0)
    key = ("bybit", "user01")
    drafts = notifier.evaluate(
        key,
        _snapshot(ts_ms=0, seq=1, prices={SYMBOL: 0.0, "BAD/USDT:USDT": None, "X/USDT:USDT": 100.0}),
        now_ms=0,
    )
    assert drafts == []
    drafts = notifier.evaluate(
        key,
        _snapshot(ts_ms=5 * 60_000, seq=2, prices={SYMBOL: 0.0, "BAD/USDT:USDT": None, "X/USDT:USDT": 106.0}),
        now_ms=5 * 60_000,
    )
    assert len(drafts) == 1
    assert "X/USDT:USDT" in drafts[0].subject


# -- upnl_change rule --------------------------------------------------------


def _upnl_notifier(**rule):
    merged = {"quote": 50.0, "cooldown_minutes": 0}
    merged.update(rule)
    return MonitorNotifier.from_config(_minimal_config({"upnl_change": merged}))


def test_upnl_change_gain_triggers_and_resets_baseline():
    notifier = _upnl_notifier()
    key = ("bybit", "user01")
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=0, seq=1, positions={SYMBOL: _position("long", 1.0, 0.0)}), now_ms=0
    )
    assert drafts == []
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=60_000, seq=2, positions={SYMBOL: _position("long", 1.0, 60.0)}), now_ms=60_000
    )
    assert len(drafts) == 1
    assert drafts[0].rule == "upnl_change"
    assert "long" in drafts[0].subject
    # Small drift from the new baseline does not re-alert.
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=120_000, seq=3, positions={SYMBOL: _position("long", 1.0, 70.0)}), now_ms=120_000
    )
    assert drafts == []
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=180_000, seq=4, positions={SYMBOL: _position("long", 1.0, 200.0)}), now_ms=180_000
    )
    assert len(drafts) == 1


def test_upnl_change_direction_gain_ignores_drops():
    notifier = _upnl_notifier(direction="gain")
    key = ("bybit", "user01")
    notifier.evaluate(
        key, _snapshot(ts_ms=0, seq=1, positions={SYMBOL: _position("long", 1.0, 0.0)}), now_ms=0
    )
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=60_000, seq=2, positions={SYMBOL: _position("long", 1.0, -80.0)}), now_ms=60_000
    )
    assert drafts == []
    # direction=drop flips the behavior
    notifier = _upnl_notifier(direction="drop")
    notifier.evaluate(
        key, _snapshot(ts_ms=0, seq=1, positions={SYMBOL: _position("long", 1.0, 0.0)}), now_ms=0
    )
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=60_000, seq=2, positions={SYMBOL: _position("long", 1.0, -80.0)}), now_ms=60_000
    )
    assert len(drafts) == 1


def test_upnl_change_resets_baseline_on_size_change_and_close():
    notifier = _upnl_notifier()
    key = ("bybit", "user01")
    notifier.evaluate(
        key, _snapshot(ts_ms=0, seq=1, positions={SYMBOL: _position("short", -2.0, 0.0)}), now_ms=0
    )
    # A resized position re-baselines instead of comparing across positions.
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=60_000, seq=2, positions={SYMBOL: _position("short", -4.0, 500.0)}), now_ms=60_000
    )
    assert drafts == []
    # A closed position clears its baseline entirely.
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=120_000, seq=3, positions={SYMBOL: _position("short", 0.0, 0.0)}), now_ms=120_000
    )
    assert drafts == []


# -- stop_loss rule ----------------------------------------------------------


def _hsl_notifier(**rule):
    merged = {"cooldown_minutes": 30}
    merged.update(rule)
    return MonitorNotifier.from_config(_minimal_config({"stop_loss": merged}))


def _scopes(action, symbol=None, pside=None):
    return [{"action": action, "symbol": symbol, "pside": pside, "tier": "green" if action == "normal" else "red"}]


def test_stop_loss_transition_recovery_and_cooldown():
    notifier = _hsl_notifier()  # cooldown_minutes=30
    key = ("bybit", "user01")
    # First observation is a baseline, even if already protective.
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=0, seq=1, hsl_scopes=_scopes("panic", SYMBOL, "short"), hsl_tier="red"), now_ms=0
    )
    assert drafts == []
    # Staying protective does not re-alert.
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=60_000, seq=2, hsl_scopes=_scopes("panic", SYMBOL, "short"), hsl_tier="red"), now_ms=60_000
    )
    assert drafts == []
    # Recovery back to normal alerts.
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=120_000, seq=3, hsl_scopes=_scopes("normal"), hsl_tier="green"), now_ms=120_000
    )
    assert len(drafts) == 1
    assert "cleared" in drafts[0].subject
    # A fresh protective transition inside the cooldown stays silent.
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=180_000, seq=4, hsl_scopes=_scopes("panic", SYMBOL, "short"), hsl_tier="red"), now_ms=180_000
    )
    assert drafts == []
    # After the cooldown a recovery transition alerts again.
    drafts = notifier.evaluate(
        key,
        _snapshot(ts_ms=2_000_000, seq=5, hsl_scopes=_scopes("normal"), hsl_tier="green"),
        now_ms=2_000_000,
    )
    assert len(drafts) == 1
    assert "cleared" in drafts[0].subject


def test_stop_loss_halted_counts_as_protective():
    notifier = _hsl_notifier()
    key = ("bybit", "user01")
    notifier.evaluate(
        key, _snapshot(ts_ms=0, seq=1, hsl_scopes=_scopes("normal"), hsl_tier="green"), now_ms=0
    )
    drafts = notifier.evaluate(
        key, _snapshot(ts_ms=60_000, seq=2, hsl_scopes=_scopes("halted"), hsl_tier="red"), now_ms=60_000
    )
    assert len(drafts) == 1


def test_stop_loss_ignores_missing_hsl_section():
    notifier = _hsl_notifier()
    drafts = notifier.evaluate(("bybit", "user01"), _snapshot(ts_ms=0, seq=1), now_ms=0)
    assert drafts == []


# -- dispatch ----------------------------------------------------------------


def _sending_notifier(sent, error=None, **kwargs):
    config = _minimal_config({"stop_loss": {"cooldown_minutes": 0}})
    config.update(kwargs)

    def send_func(message):
        if error is not None:
            raise error
        sent.append(message["Subject"])

    return MonitorNotifier.from_config(config, send_func=send_func)


async def test_dispatch_sends_email_and_flush_waits():
    sent = []
    notifier = _sending_notifier(sent)
    draft = monitor_notifier.NotificationDraft(
        rule="stop_loss", exchange="bybit", user="user01", subject="s1", body="b1"
    )
    await notifier.dispatch([draft], now_ms=1000)
    await notifier.flush()
    assert sent == ["s1"]
    status = notifier.status()
    assert status["sent_total"] == 1
    assert status["failed_total"] == 0
    assert status["last_sent_ts_ms"] == 1000


async def test_dispatch_failure_is_contained():
    sent = []
    notifier = _sending_notifier(sent, error=RuntimeError("smtp down"))
    draft = monitor_notifier.NotificationDraft(
        rule="stop_loss", exchange="bybit", user="user01", subject="s1", body="b1"
    )
    await notifier.dispatch([draft], now_ms=1000)
    await notifier.flush()
    assert sent == []
    assert notifier.status()["failed_total"] == 1


async def test_dispatch_hourly_cap_drops_excess():
    sent = []
    notifier = _sending_notifier(sent, max_emails_per_hour=1)
    drafts = [
        monitor_notifier.NotificationDraft(rule="stop_loss", exchange="bybit", user="u", subject=f"s{i}", body="b")
        for i in range(2)
    ]
    await notifier.dispatch(drafts, now_ms=1000)
    await notifier.flush()
    assert sent == ["s0"]
    status = notifier.status()
    assert status["rate_limited_total"] == 1
    assert status["sent_total"] == 1


# -- relay integration -------------------------------------------------------


def _write_json(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


async def test_relay_polls_snapshots_into_notifier(tmp_path):
    sent = []
    config = _minimal_config({"price_change": {"pct": 5.0, "window_minutes": 60, "cooldown_minutes": 0}})
    notifier = MonitorNotifier.from_config(
        config, send_func=lambda message: sent.append(message["Subject"])
    )
    relay = MonitorRelay(monitor_root=str(tmp_path / "monitor"), notifier=notifier)
    root = tmp_path / "monitor" / "bybit" / "user01"
    _write_json(root / "manifest.json", {"exchange": "bybit", "user": "user01", "last_seq": 1})
    _write_json(
        root / "state.latest.json",
        _snapshot(ts_ms=1_000, seq=1, prices={SYMBOL: 100.0}),
    )
    await relay.poll_once()
    assert sent == []
    # Same snapshot content and mtime bucket: no re-evaluation needed for correctness,
    # but a new seq must be evaluated.
    _write_json(
        root / "state.latest.json",
        _snapshot(ts_ms=6 * 60_000, seq=2, prices={SYMBOL: 106.5}),
    )
    await relay.poll_once()
    await notifier.flush()
    assert len(sent) == 1
    assert "price" in sent[0]
    health = relay.build_health_payload()
    assert health["notifier"]["enabled"] is True
    assert health["notifier"]["rules"]["price_change"] is True


async def test_relay_health_reports_disabled_notifier(tmp_path):
    relay = MonitorRelay(monitor_root=str(tmp_path / "monitor"))
    assert relay.build_health_payload()["notifier"] == {"enabled": False}


# -- web settings surface ------------------------------------------------------

MINIMAL_STORED_CONFIG = {
    "smtp": {"host": "smtp.example.com", "port": 465, "username": "bot@example.com", "password": "secret"},
    "recipients": ["operator@example.com"],
    "rules": {"stop_loss": {"cooldown_minutes": 5}},
}


def _make_app(tmp_path, *, mode, config=..., monitor_root=None):
    store = tmp_path / "notify.json"
    if config is not ...:
        store.write_text(json.dumps(config), encoding="utf-8")
    app = create_monitor_relay_app(
        monitor_root=str(monitor_root if monitor_root is not None else tmp_path / "monitor"),
        notify_config_path=str(store) if mode != "off" else None,
        notify_mode=mode,
    )
    return app, store


def _get(app, path="/notify/settings"):
    return _handle_notify_settings_get(make_mocked_request("GET", path, app=app))


def _post(app, payload, path="/notify/settings", origin="http://127.0.0.1:8765"):
    headers = {"Host": "127.0.0.1:8765", "Origin": origin}
    request = make_mocked_request("POST", path, headers=headers, app=app)
    request._read_bytes = json.dumps(payload).encode()
    return _handle_notify_settings_post(request)


def _post_test(app, origin="http://127.0.0.1:8765"):
    headers = {"Host": "127.0.0.1:8765", "Origin": origin}
    return _handle_notify_test(make_mocked_request("POST", "/notify/test", headers=headers, app=app))


def test_notify_mode_resolution_and_validation(tmp_path):
    app, _ = _make_app(tmp_path, mode="off")
    assert app[NOTIFY_MODE_APP_KEY] == "off"
    config_path = tmp_path / "n.json"
    config_path.write_text(json.dumps(MINIMAL_STORED_CONFIG), encoding="utf-8")
    app = create_monitor_relay_app(monitor_root=str(tmp_path / "monitor"), notify_config_path=str(config_path))
    assert app[NOTIFY_MODE_APP_KEY] == "file"
    with pytest.raises(ValueError, match="notify mode"):
        create_monitor_relay_app(monitor_root=str(tmp_path / "monitor"), notify_mode="bogus")
    with pytest.raises(ValueError, match="--notify-config is required"):
        create_monitor_relay_app(monitor_root=str(tmp_path / "monitor"), notify_mode="web")
    with pytest.raises(ValueError, match="--notify-config is required"):
        create_monitor_relay_app(monitor_root=str(tmp_path / "monitor"), notify_mode="file")


def test_file_mode_rejects_broken_config_at_startup(tmp_path):
    (tmp_path / "notify.json").write_text("{broken", encoding="utf-8")
    with pytest.raises(ValueError, match="not valid JSON"):
        _make_app(tmp_path, mode="file")


async def test_web_mode_broken_store_starts_unconfigured(tmp_path):
    (tmp_path / "notify.json").write_text("{broken", encoding="utf-8")
    app, _ = _make_app(tmp_path, mode="web", config=None)
    response = await _get(app)
    payload = json.loads(response.text)
    assert payload["mode"] == "web"
    assert payload["editable"] is True
    assert payload["configured"] is False
    assert payload["error"]


async def test_get_settings_masks_password(tmp_path):
    app, _ = _make_app(tmp_path, mode="file", config=MINIMAL_STORED_CONFIG)
    payload = json.loads((await _get(app)).text)
    assert payload["configured"] is True
    assert payload["editable"] is False
    smtp = payload["settings"]["smtp"]
    assert "password" not in smtp
    assert smtp["password_set"] is True
    assert payload["settings"]["recipients"] == ["operator@example.com"]


async def test_post_settings_rejected_outside_web_mode(tmp_path):
    app, _ = _make_app(tmp_path, mode="file", config=MINIMAL_STORED_CONFIG)
    with pytest.raises(Exception) as excinfo:
        await _post(app, MINIMAL_STORED_CONFIG)
    assert excinfo.value.status_code == 403
    app, _ = _make_app(tmp_path, mode="off")
    with pytest.raises(Exception) as excinfo:
        await _post(app, MINIMAL_STORED_CONFIG)
    assert excinfo.value.status_code == 403


async def test_post_settings_requires_monitor_login(tmp_path, monkeypatch):
    monkeypatch.delenv("PB_MONITOR_USERNAME", raising=False)
    monkeypatch.delenv("PB_MONITOR_PASSWORD", raising=False)
    monkeypatch.delenv("PB_MONITOR_USERS_FILE", raising=False)
    app, _ = _make_app(tmp_path, mode="web", config=None)
    with pytest.raises(Exception) as excinfo:
        await _post(app, MINIMAL_STORED_CONFIG)
    assert excinfo.value.status_code == 503


async def test_post_settings_rejects_foreign_origin(tmp_path, monkeypatch):
    monkeypatch.setenv("PB_MONITOR_USERNAME", "u")
    monkeypatch.setenv("PB_MONITOR_PASSWORD", "p")
    app, _ = _make_app(tmp_path, mode="web", config=None)
    with pytest.raises(Exception) as excinfo:
        await _post(app, MINIMAL_STORED_CONFIG, origin="https://foreign.example")
    assert excinfo.value.status_code == 403


async def test_post_settings_validates_and_saves(tmp_path, monkeypatch):
    monkeypatch.setenv("PB_MONITOR_USERNAME", "u")
    monkeypatch.setenv("PB_MONITOR_PASSWORD", "p")
    app, store = _make_app(tmp_path, mode="web", config=None)
    with pytest.raises(Exception) as excinfo:
        await _post(app, {"smtp": {"host": ""}, "recipients": []})
    assert excinfo.value.status_code == 400
    response = await _post(app, MINIMAL_STORED_CONFIG)
    payload = json.loads(response.text)
    assert payload["ok"] is True
    assert "password" not in payload["settings"]["smtp"]
    saved = json.loads(store.read_text(encoding="utf-8"))
    assert saved["smtp"]["password"] == "secret"
    assert store.stat().st_mode & 0o777 == 0o600
    relay = app[monitor_relay_key()]
    assert relay.notifier is not None
    assert relay.notifier.stop_loss is not None
    # A follow-up save with a blank password keeps the stored credential.
    updated = json.loads(json.dumps(MINIMAL_STORED_CONFIG))
    updated["smtp"]["password"] = ""
    response = await _post(app, updated)
    assert json.loads(response.text)["ok"] is True
    saved = json.loads(store.read_text(encoding="utf-8"))
    assert saved["smtp"]["password"] == "secret"


def monitor_relay_key():
    from monitor_relay import RELAY_APP_KEY

    return RELAY_APP_KEY


def test_carry_over_password_variants():
    previous = {"smtp": {"host": "h", "port": 465, "username": "u", "password": "old"}}
    updated = monitor_notifier.carry_over_password(
        {"smtp": {"host": "h", "port": 465, "username": "u", "password": ""}}, previous
    )
    assert updated["smtp"]["password"] == "old"
    updated = monitor_notifier.carry_over_password(
        {"smtp": {"host": "h", "port": 465, "username": "u", "password": "new"}}, previous
    )
    assert updated["smtp"]["password"] == "new"
    updated = monitor_notifier.carry_over_password(
        {"smtp": {"host": "h", "port": 465, "username": "", "password": ""}}, previous
    )
    assert updated["smtp"].get("password") == ""


async def test_notify_test_endpoint(tmp_path, monkeypatch):
    sent = []

    def fake_send(self, message):
        sent.append(message["Subject"])

    monkeypatch.setattr(MonitorNotifier, "_send_sync", fake_send)
    monkeypatch.setenv("PB_MONITOR_USERNAME", "u")
    monkeypatch.setenv("PB_MONITOR_PASSWORD", "p")
    app, _ = _make_app(tmp_path, mode="file", config=MINIMAL_STORED_CONFIG)
    payload = json.loads((await _post_test(app)).text)
    assert payload["ok"] is True
    assert sent == ["[passivbot] monitor test email"]
    assert payload["status"]["sent_total"] == 1
    app, _ = _make_app(tmp_path, mode="off")
    with pytest.raises(Exception) as excinfo:
        await _post_test(app)
    assert excinfo.value.status_code == 403
    app, _ = _make_app(tmp_path, mode="web", config=None)
    with pytest.raises(Exception) as excinfo:
        await _post_test(app)
    assert excinfo.value.status_code == 409
