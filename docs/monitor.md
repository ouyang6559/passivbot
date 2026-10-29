# Monitor Relay

Passivbot's monitor stack is split into two layers:

1. The live bot can publish local monitor artifacts under `monitor/<exchange>/<user>/`.
2. The relay can auto-discover those artifacts and expose them over a read-only HTTP/websocket interface for local tools.

## Start The Relay

```bash
passivbot tool monitor-relay --monitor-root monitor
```

Direct script usage also works:

```bash
python src/tools/monitor_relay.py --monitor-root monitor
```

Default bind address is `127.0.0.1:8765`.

Browser WebSocket connections must use an allowed origin (scheme, host, and port). By default,
the relay allows localhost, loopback addresses, and the configured bind host on its bind port.
For an authenticated HTTPS reverse proxy, add `--allowed-origin https://monitor.example.com`
and preserve the public `Host` header. Repeat this option for additional public origins.
Forwarded headers do not grant trust. HTTP requests also require an allowed host to prevent
DNS rebinding. Native clients without an `Origin` header remain supported on allowed hosts.
The relay can require a single local dashboard account when `PB_MONITOR_USERNAME` and
`PB_MONITOR_PASSWORD` are both set. The browser receives an expiring HttpOnly, SameSite=Strict
cookie; credentials are sent only in the same-origin login request body. If neither variable is
set, authentication remains disabled for backwards compatibility. Do not expose an unconfigured
relay to an untrusted network. For TLS-terminating reverse proxies set
`PB_MONITOR_COOKIE_SECURE=1` in the relay environment so the session cookie is Secure. Sign-in
sessions last 8 hours by default; ticking "Remember me" on the login form requests a 30-day
session instead (sent as a boolean `remember` field in the login request). The browser's own
password manager remains the only place a password is ever stored.

### Multiple Dashboard Logins

For independent logins, use a private password file instead of the single-account environment
variables. Create accounts locally with the offline tool; passwords are prompted twice and stored
as salted PBKDF2-SHA256 hashes, not plaintext. Keep the file outside the repository.

```bash
passivbot tool monitor-users set alice
passivbot tool monitor-users set bob
passivbot tool monitor-users list
export PB_MONITOR_USERS_FILE="$HOME/.config/passivbot/monitor-users.json"
```

The tool and relay both accept `PB_MONITOR_USERS_FILE`; the tool also accepts `--file PATH` before
the subcommand. Run `set alice` again to reset Alice's password, or `delete alice` to remove her
login. Updates are read without restarting the relay. Resetting or deleting one account invalidates
its existing cookies without logging out other users; open streams stop before another live message
is sent, or within 10 seconds when idle. An empty account list still requires authentication.

When `PB_MONITOR_USERS_FILE` is set, it takes precedence over `PB_MONITOR_USERNAME` and
`PB_MONITOR_PASSWORD`. A missing or malformed file makes protected data unavailable; it never
falls back to anonymous access or the legacy account. The existing single-account configuration
continues to work when no password-file path is configured.

These are shared-access dashboard accounts: every login can see the same bots and use the same
enabled features, including container controls if configured. Login usernames are separate from
the exchange account names in monitor paths. This does not add roles or tenant data isolation.

For `docker-compose.multi-live.yaml`, create the file on the host, then configure the monitor's
environment and read-only directory mount:

```bash
export PB_MONITOR_USERS_FILE=/data/monitor-auth/monitor-users.json
export PB_MONITOR_AUTH_BIND="$HOME/.config/passivbot:/data/monitor-auth:ro"
```

Manage that file on the host with `monitor-users --file "$HOME/.config/passivbot/monitor-users.json"`.
Mount its parent directory rather than a single file so atomic password-file replacements become
visible in the container. The directory must be readable by the monitor's container user.

The Settings page also has a CoinMarketCap picker. Set `PB_CMC_API_KEY` on the relay; the key
stays server-side and the relay caches the latest 500 USD listings for 15 minutes. Chosen symbols
are saved only in that browser and can be copied for review. This read-only dashboard does not
write a selected list into a bot configuration.

The Settings page can also manage existing `passivbot-live-01` and `passivbot-live-02` Compose
containers. This is disabled by default. To enable it, configure monitor login and set
`PB_MONITOR_DOCKER_CONTROL=1` plus `PB_DOCKER_SOCKET_BIND=/var/run/docker.sock:/run/docker.sock:ro`
for the monitor service. Only the four declared live Compose service names are accepted; the
control cannot create missing containers. Stopping a running container stops its bot process.
Access to the Docker socket grants broad control over the host Docker daemon, so enable this only
on a trusted machine and network. This feature does not change bot configuration or issue exchange
requests.

The relay is intended to be a single long-running process per repo checkout:

1. Start it before or after any bot.
2. It auto-detects active monitor publishers under `monitor/`.
3. It keeps relaying as bots start, go briefly quiet, stop, or restart.
4. One relay can fan in any number of bots from the same repo.
5. Bot presence is sticky: bots move from `active` to `stale` before they are pruned, so short quiet periods do not flicker the feed or dashboard.

## Endpoints

- `GET /health`
  - Returns discovered monitor roots, relay presence status (`active`, `stale`, `offline`), and relay health metadata.
- `GET /branding`
  - Public; returns the operator-customizable dashboard branding (`name`, `mark`, `logo_url`).
  - Configure with `PB_MONITOR_BRAND_NAME` (default `Passivbot Monitor`), `PB_MONITOR_BRAND_MARK`
    (default `PB`, max 4 chars) and `PB_MONITOR_BRAND_LOGO` (an `http(s)://` or `data:image/` URL;
    other schemes are ignored). The dashboard applies them to the browser tab title, the top-bar
    logo and name, the favicon and the login title before authentication.
- `GET /snapshot`
  - Returns the latest snapshot envelope for one selected bot when `exchange` and `user` are provided.
  - Otherwise returns a `snapshot_bundle` containing the latest snapshot envelopes for all visible bots (`active` + sticky `stale`).
- `GET /pnl_stats`
  - Returns realized-PnL statistics for discovered monitor roots, optionally narrowed to one bot with `exchange` and `user`.
  - Computed offline from the local fill-events cache; see "PnL Statistics" below.
- `GET /fills`
  - Returns the newest individual fills for exactly one account (`exchange` + `user` required), from the same offline fill-events cache; `limit` (default 200, max 500) and an optional `symbol` filter.
  - Each row carries `pnl_class` (`authoritative`/`pending`/`synthetic`/`unrecognized`); the dashboard colors authoritative PnL green/red and mutes the rest.
- `GET /dashboard`
  - Serves a static browser dashboard bootstrapped from the same relay contract.
- `GET /ws`
  - With `exchange` and `user`, streams one selected bot.
  - Without filters, sends startup snapshots for all visible bots, replays recent messages across all visible bots, then streams live updates from all visible bots on one websocket.
  - All snapshot, event, and history messages carry `exchange` and `user` so consumers can differentiate bots.

## Notes

- The relay is read-only. It does not mutate monitor artifacts.
- The websocket stream is intended for local dashboards, TUIs, replay tooling, and other fan-in consumers.
- The browser dashboard and TUI both consume the same read-only `/snapshot` + `/ws` surface.

## Web Dashboard

The relay also serves the main browser monitor:

```bash
passivbot tool monitor-web
```

If you prefer to manage the relay yourself:

```bash
passivbot tool monitor-relay --monitor-root monitor
```

Current behavior:

1. Connects to the aggregate `/snapshot` + `/ws` relay feed for all visible bots
2. Shows a dense overview card for every visible bot discovered by the relay
3. Lets operators click any bot card to focus it without restarting the dashboard
4. Keeps a focused-bot detail view for summary, focus, positions, trailing, forager, unstuck, recent events, recent ticks, and recent orders
5. Shows a "Recent Fills" (历史成交) panel on the detail view backed by `GET /fills`: individual
   fills newest-first with green-profit/red-loss coloring; authoritative fills whose absolute net
   PnL exceeds 2 quote units get a tinted background row (win/loss tint); pending/synthetic rows
   are muted and uncolored
6. Preserves a separate symbol focus inside the currently selected bot
7. Marks temporarily quiet bots as `stale` instead of dropping them immediately, and only prunes them after a longer offline timeout
8. Accepts optional `exchange`, `user`, and `symbol` query params for initial focus only; the dashboard still consumes the multiplexed relay feed

Example initial-focus URL:

```text
http://127.0.0.1:8765/dashboard?exchange=bitget&user=bitget_01&symbol=BTC/USDT:USDT
```

## PnL Statistics

The dashboard includes a `PnL Statistics` panel backed by the relay's read-only
`GET /pnl_stats` endpoint.

1. Data source: the local fill-events cache at `caches/fill_events/<exchange>/<user>`
   (`--fill-cache-root` on the relay overrides the root). The relay reads it offline: no
   credentials, no bot instantiation, no network calls.
2. Totals follow the canonical fill-events contract: gross PnL, signed fees, and net
   (`pnl + fee_paid`) count authoritative rows only. Pending/synthetic/unrecognized rows are
   surfaced as separate counts and never enter totals.
3. The panel shows summary cards, daily/weekly/monthly period tables with cumulative net PnL,
   a cumulative return curve, and per-symbol rankings (net, gross, fees, trades, quote volume,
   win/loss). Traded volume is the sum of `abs(qty * price * c_mult)` over authoritative
   fills for the selected period; pending/synthetic rows never contribute. Each bucket also
   exposes `volume_by_quote` (for example `{"USDT": 1010.0}`), and the dashboard renders the total with
   the USDT/USDC breakdown inline.
4. Return rate divides cumulative net PnL by the latest monitor equity. The starting
   balance is not reconstructed, so this is not a return on initial capital; deposits or
   withdrawals inside the cache coverage window also distort it. When the snapshot equity
   is missing, zero, negative, or non-finite, `return_rate` is `null` instead of a guessed
   value.
5. Statistics cover every discovered monitor root (even offline bots). Accounts without a fill
   cache, with a legacy-contract cache, or with unreadable files report
   `available: false` plus a bounded reason; the relay never fabricates zeros for them.
6. Computed payloads are cached in the relay for a short TTL (default 10 s).

## Email Notifications

The relay can send email alerts derived from the monitor snapshots it already tails. The
feature is controlled by a three-state switch (`--notify-mode` or `PB_MONITOR_NOTIFY_MODE`):

| Mode | Behavior |
|---|---|
| `off` (default without config) | Notifications are forbidden entirely, even if a config file exists. |
| `file` (default when `--notify-config` is set) | Notifications come from the config file; web editing is rejected. |
| `web` | The dashboard may edit the settings, saved atomically to the config file and hot-reloaded without a relay restart. Requires an authenticated monitor login. |

```bash
passivbot tool monitor-relay --monitor-root monitor \
  --notify-mode file \
  --notify-config configs/examples/monitor_notify.json
# or: PB_MONITOR_NOTIFY_CONFIG=/path/to/notify.json PB_MONITOR_NOTIFY_MODE=web
```

In `web` mode the Settings page shows an "Email alerts" panel with the SMTP account,
recipients, rule thresholds, a save button (applies immediately) and a "send test email"
button. The settings file must be writable by the relay. The SMTP password is never sent
back to the browser; leaving the password field blank keeps the stored credential. Editing
and test emails require a configured monitor login (`PB_MONITOR_USERNAME`/`PB_MONITOR_PASSWORD`
or `PB_MONITOR_USERS_FILE`) so a public relay cannot be abused; requests must be same-origin.
In `file` mode the panel is read-only with a test-email button; `GET /notify/settings`
returns the masked configuration for both modes. A broken settings file is fatal at startup
in `file` mode; in `web` mode the relay starts unconfigured and the panel shows the error.

The config is a single JSON file (see `configs/examples/monitor_notify.json`):

1. `smtp`: `host`, `port`, `username`, and either `password` or `password_env` (name of an
   environment variable holding the password; preferred). `security` is `ssl`, `starttls`,
   or `none`, inferred from the port (`465` → `ssl`, otherwise `starttls`) when omitted.
   `sender` and `timeout_seconds` are optional.
2. `recipients`: non-empty list of destination addresses.
3. `max_emails_per_hour`: global safety cap (default 30). Excess alerts are dropped with a
   log line instead of flooding the mailbox.
4. `rules`: each rule is optional and independently configured; a missing rule is disabled.

| Rule | Triggers when | Key settings |
|---|---|---|
| `price_change` | a symbol's price moves ≥ `pct`% within `window_minutes` (rise and/or fall via `direction`: `both`/`up`/`down`) | `pct`, `window_minutes`, `cooldown_minutes`, `direction` |
| `upnl_change` | a held position's unrealized PnL changes by ≥ `quote` quote-currency units versus its baseline (default alerts gains only; `direction`: `both`/`gain`/`drop`) | `quote`, `cooldown_minutes`, `direction` |
| `stop_loss` | the Equity Hard Stop Loss engages protective `panic`/`halted` actions, and again when all scopes recover to normal | `cooldown_minutes` |

Per-rule `cooldown_minutes` rate-limit repeated alerts per account/symbol. Prices come from
the snapshot `market` section; unrealized PnL from `positions`; stop-loss transitions from
the `hsl.scopes` actions.

Behavior notes:

1. Notifications are observability-only. They never affect bot runtime behavior or trading
   decisions, and a failed send is logged and counted in `GET /health` (`notifier` section)
   without impacting the relay.
2. Rule state is RAM-only. After a relay restart the price window and PnL baselines rebuild
   from live snapshots and the first HSL observation is a baseline, so a restart may miss
   one in-flight alert; it never fabricates one.
3. A configured-but-missing or malformed notify config fails relay startup loudly in `file`
   mode; in `web` mode the relay starts unconfigured and the settings panel shows the error.
   No config means notifications disabled.
4. For the Docker multi-live setup, pass `PB_MONITOR_NOTIFY_CONFIG=/data/monitor-notify/notify.json`
   and bind-mount the host file with
   `PB_MONITOR_NOTIFY_BIND=./path/to/notify.json:/data/monitor-notify/notify.json:ro`.

## Terminal TUI

The repo also includes a minimal terminal reader against the relay:

```bash
passivbot tool monitor-tui --relay-url http://127.0.0.1:8765
```

When multiple monitor roots are available on the relay, select one bot explicitly:

```bash
passivbot tool monitor-tui \
  --relay-url http://127.0.0.1:8765 \
  --exchange bitget \
  --user bitget_01 \
  --focus-symbol BTC/USDT:USDT
```

Current behavior:

1. Bootstraps current-state panels from `/snapshot`
2. Keeps recent events and price ticks live through `/ws`
3. Supports `focus`, `pause`, `resume`, `dump`, `clear`, `help`, `quit`, and `exit`
4. Renders a lightweight boxed terminal dashboard without reading bot memory or raw monitor files directly

## Monitor Dev Wrapper

For local monitor iteration there is also a convenience wrapper:

```bash
passivbot tool monitor-dev --exchange bitget --user bitget_01
```

Current behavior:

1. Reuses an existing relay if one is already healthy at the target `--relay-url`
2. Otherwise launches the relay automatically for local relay URLs
3. Selects the newest `logs/*.log` file by default unless `--log-file` is provided
4. Passes the selected bot log into the TUI for local tailing

Live bots now keep both:

- a timestamped per-run logfile under `logs/`
- a stable `logs/{user}.log` alias to the current run; without Windows symlink privileges this is a
  text pointer which the built-in monitor follows automatically

So local monitor tooling can either follow the stable per-user path explicitly or let `monitor-dev`
pick the newest logfile automatically.
