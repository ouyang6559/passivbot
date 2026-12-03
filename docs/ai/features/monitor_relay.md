# Monitor Relay

## Contract

1. The relay is read-only and must not affect bot runtime behavior or trading decisions.
2. The monitor root on disk remains the source of truth; the relay is a network view over that data.
3. WebSocket clients receive a snapshot first, then recent replay and live event/history updates.
4. Relay failures must stay contained to the relay process and must not require bot-process changes.
5. Browser WebSocket requests must have a configured allowed origin before any monitor data is loaded or sent. HTTP Host headers must match configured origin authorities, preventing DNS rebinding. Originless native clients remain supported; these checks are not authentication. Proxy origins are configured explicitly, without trusting forwarded headers.
6. `GET /pnl_stats` reads the local fill-events cache offline (no credentials, no bot, no network) and must stay observability-only. It applies the fill-events contract: authoritative rows only in totals, pending/synthetic/unrecognized rows surfaced separately, and legacy-contract or unreadable caches reported as `available: false` with a bounded reason instead of invented statistics. `GET /fills` reads the same cache with the same failure semantics for the per-account fills list: exactly one account is selected, the row count is hard-capped, rows are newest-first, and every row carries its `pnl_class` so consumers color authoritative PnL only.
7. Email notifications are observability-only. The notifier consumes snapshots the relay
   already tails, never writes monitor data, and sending happens outside the poll loop as
   contained tasks. SMTP failures are logged and counted, never raised into the relay.
   Rule state is RAM-only and rebuilds from live snapshots after a restart: the first HSL
   observation is a baseline (a restart may miss one in-flight alert, never fabricate one).
   A configured-but-missing or malformed notify config is fatal at relay startup; no config
   means notifications disabled. Per-rule cooldowns and a global hourly cap bound mail
   volume; `GET /health` exposes the notifier status and counters.
8. The notify mode switch (`off`/`file`/`web`) owns the settings surface. `off` forbids the
   feature; `file` makes the config file the only authority and rejects web edits; `web`
   lets the dashboard edit settings. Web saves require an enabled monitor login plus a
   same-origin request, are validated before an atomic owner-only file write, and hot-swap
   the notifier (rule state resets). The SMTP password never leaves the server: GET
   responses are masked, and a blank password on save keeps the stored credential. In
   `web` mode a broken store starts unconfigured with the error surfaced instead of
   killing the relay. Test emails report delivery from the sender counters.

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
15. Branding is operator deployment configuration served through the public `GET /branding`
    endpoint: bounded env-sourced name/mark plus a scheme-restricted logo URL (`http(s)` or
    `data:image/` only, others ignored). The dashboard treats it as inert display data applied
    pre-authentication; it never widens relay authority.
16. Period, trailing and symbol buckets expose `volume` and `volume_by_quote`: the total and the
    per-quote breakdown of absolute quote notional (`abs(qty * price * c_mult)`, where `c_mult`
    is the fill's contract multiplier) over authoritative fills only. The quote currency is
    derived from the symbol (`BASE/QUOTE:SETTLE`), so USDT and USDC
    fills are kept separate and never summed into a single unitless number. Volume is
    quote-denominated turnover, not base-asset quantity; pending/synthetic/unrecognized rows never
    contribute, and unparseable or non-finite `qty`/`price` contribute zero. The dashboard renders
    the total with the quote breakdown inline.

8. Subscribe before sending snapshots and replay so new messages reach the bounded live queue.
   Replay and queued live delivery may overlap. Queue overflow still requires resync.
9. The request handler consumes WebSocket control frames while a separate sender publishes messages.
   A disconnected client releases its subscription even if no new rows are available.

## Validation

1. Snapshot and health handlers should work without binding sockets.
2. Aggregate snapshot/websocket handlers should work clearly when `exchange` + `user` are omitted.
3. WebSocket flow should send snapshot first, then replay backlog, then live updates.
4. New current files created after relay startup should publish their first entries.
5. Dashboard routes should serve expected static assets without binding sockets.
6. Browser dashboard should remain multi-bot first-class even when query params are used for initial focus.
7. `/pnl_stats` should work without binding sockets: filtered and unfiltered bundles, both-filters-required errors, unknown-root 404, missing-cache unavailability without directory creation, and baseline equity from the persisted snapshot.
8. PnL aggregation tests should cover period buckets, symbol ranking, fee/net splits, pending/synthetic exclusion, null-baseline return rates, quote-volume sums, and legacy-contract cache rejection. Fills tests should cover newest-first ordering, limit capping, the symbol filter, pending-row flagging, unavailable caches without directory creation, and endpoint account-selection errors.
9. The dashboard PnL curve helper should stay a self-contained function exercisable by the node slice smoke.
10. Period symbol rows should reconcile long/short gross PnL and fees to explicit position-side
    fills, and their displayed shares should use the selected period totals.
11. Authentication tests should cover independent concurrent logins, per-account reset/deletion,
    malformed password-file rejection, legacy compatibility, protected HTTP/WebSocket routes,
    stream revocation, password-file permissions, and offline account management without secrets
    in command arguments or output.
12. Notifier tests should cover config validation (missing/bad SMTP fields, unknown keys/rules,
    password_env resolution), each rule's trigger/quiet/cooldown behavior, baseline resets on
    position changes, first-observation HSL baselining, contained send failures, the hourly cap,
    and relay-poll end-to-end dispatch with the notifier status in `/health`.
13. Notify settings-surface tests should cover mode resolution and startup failures, masked
    GET responses, mode/auth/origin gating on saves, password carry-over, atomic validated
    writes with owner-only permissions, hot-swap after save, and test-email delivery
    reporting.

## Key Code

- `src/monitor_relay.py`
- `src/monitor_notifier.py`
- `src/monitor_branding.py`
- `src/monitor_auth.py`
- `src/monitor_auth_users.py`
- `src/tools/monitor_users.py`
- `src/monitor_pnl_stats.py`
- `src/monitor_dashboard_static/index.html`
- `src/monitor_dashboard_static/dashboard.css`
- `src/monitor_dashboard_static/dashboard.js`
- `src/tools/monitor_relay.py`
- `tests/test_monitor_relay.py`
- `tests/test_monitor_notifier.py`
- `tests/test_monitor_branding.py`
- `tests/test_monitor_auth.py`
- `tests/test_monitor_pnl_stats.py`
- `docs/monitor.md`
