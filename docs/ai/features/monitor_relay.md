# Monitor Relay

## Contract

1. The relay is read-only and must not affect bot runtime behavior or trading decisions.
2. The monitor root on disk remains the source of truth; the relay is a network view over that data.
3. WebSocket clients must receive a snapshot first, then live-forward event/history messages.
4. Relay failures must stay contained to the relay process and must not require bot-process changes.
5. Browser WebSocket requests must have a configured allowed origin before any monitor data is loaded or sent. HTTP Host headers must match configured origin authorities, preventing DNS rebinding. Originless native clients remain supported; these checks are not authentication. Proxy origins are configured explicitly, without trusting forwarded headers.
6. `GET /pnl_stats` reads the local fill-events cache offline (no credentials, no bot, no network) and must stay observability-only. It applies the fill-events contract: authoritative rows only in totals, pending/synthetic/unrecognized rows surfaced separately, and legacy-contract or unreadable caches reported as `available: false` with a bounded reason instead of invented statistics.

## Non-Obvious Details

1. Existing current files are primed to EOF on relay startup so reconnecting the relay does not replay the entire current segment by default.
2. The websocket replay tail is read directly from the current files on connect and is independent of the live poll offsets.
3. New current files created after relay startup are tailed from the beginning so their first live entries are not skipped.
4. The relay is intentionally best-effort on malformed monitor lines: invalid JSON is skipped with a warning instead of killing the process.
5. The poll loop logs relay-side failures and continues; this is acceptable because the relay is observability-only and disk remains authoritative.
6. Browser focus selection is client-side only. Query params may choose the initial bot/symbol focus, but the dashboard still attaches to the aggregate relay feed.
7. Dashboard assets are intentionally tiny static files under `src/monitor_dashboard_static/`; keep the browser reader read-only and avoid coupling it to bot internals.
8. `fill_events_manager` is imported lazily inside the PnL-stats path so the relay still starts when fill-reader dependencies are unavailable; the reader failure surfaces as `fill_reader_unavailable`.
9. `/pnl_stats` selects accounts from discovered monitor roots with `active_only=False`, so offline bots keep statistics. The return-rate baseline comes from the bot's persisted `state.latest.json` equity; a missing, malformed, non-finite, zero or negative equity yields `baseline_equity: null` and `return_rate: null`.
10. PnL-stats payloads are cached per key with a short TTL (default 10 s, `pnl_stats_ttl_ms`); the cache is bounded and evicts expired entries first. The relay never creates fill-cache directories: a missing cache is reported, not initialized.
11. A new dashboard asset file must be added to the `_DASHBOARD_ASSETS` allowlist or it 404s.
12. Per-symbol long/short net PnL and fee breakdowns use the selected period. Net contribution
    shares use that period's total net PnL as the denominator; long/short fee shares use the
    absolute period fee total. Side values are attributed only from the fill's explicit
    `position_side`; unknown sides remain in symbol/account totals without inferred attribution.
13. Period and trailing buckets expose `long_profit`/`short_profit`/`long_loss`/`short_loss`:
    per-side sums of fills whose net PnL is positive or negative. They are sign-split fill
    sums, not order-type stop-loss detection, so entry fees and ordinary losing closes land
    on the loss side.
14. Dashboard authentication optionally uses `PB_MONITOR_USERS_FILE` for independent shared-access
    logins. This file takes precedence over legacy single-account credentials. Malformed or missing
    configured files fail closed; an empty user list does not enable anonymous access. Password
    resets and account deletion invalidate only that account's cookies. WebSocket authorization is
    rechecked before live sends and at most every 10 seconds while idle. Accounts have equal access;
    login identities do not introduce roles, bot ownership, or tenant isolation. The offline
    `monitor-users` tool stores salted password hashes and atomically replaces the private file.

## Validation

1. Snapshot and health handlers should work without binding sockets.
2. Aggregate snapshot/websocket handlers should work clearly when `exchange` + `user` are omitted.
3. WebSocket flow should send snapshot first, then replay backlog, then live updates.
4. New current files created after relay startup should publish their first entries.
5. Dashboard routes should serve expected static assets without binding sockets.
6. Browser dashboard should remain multi-bot first-class even when query params are used for initial focus.
7. `/pnl_stats` should work without binding sockets: filtered and unfiltered bundles, both-filters-required errors, unknown-root 404, missing-cache unavailability without directory creation, and baseline equity from the persisted snapshot.
8. PnL aggregation tests should cover period buckets, symbol ranking, fee/net splits, pending/synthetic exclusion, null-baseline return rates, and legacy-contract cache rejection.
9. The dashboard PnL curve helper should stay a self-contained function exercisable by the node slice smoke.
10. Period symbol rows should reconcile long/short gross PnL and fees to explicit position-side
    fills, and their displayed shares should use the selected period totals.
11. Authentication tests should cover independent concurrent logins, per-account reset/deletion,
    malformed password-file rejection, legacy compatibility, protected HTTP/WebSocket routes,
    stream revocation, password-file permissions, and offline account management without secrets
    in command arguments or output.

## Key Code

- `src/monitor_relay.py`
- `src/monitor_auth.py`
- `src/monitor_auth_users.py`
- `src/tools/monitor_users.py`
- `src/monitor_pnl_stats.py`
- `src/monitor_dashboard_static/index.html`
- `src/monitor_dashboard_static/dashboard.css`
- `src/monitor_dashboard_static/dashboard.js`
- `src/tools/monitor_relay.py`
- `tests/test_monitor_relay.py`
- `tests/test_monitor_auth.py`
- `tests/test_monitor_pnl_stats.py`
- `docs/monitor.md`
