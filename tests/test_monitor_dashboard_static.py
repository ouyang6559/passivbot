"""Dashboard 静态前端（原生 JS，relay 直托管）的纯逻辑回归测试。

不引入任何 npm 依赖：直接以 node 加载 src/monitor_dashboard_static/dashboard.js，
断言其挂到 globalThis.PassivbotMonitor 上的纯函数与 i18n 字典。没有 document 时
脚本会在导出后立即 return，因此无需 DOM。
"""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

_SCRIPT = (
    """
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = """
    + json.dumps(str(ROOT))
    + """;

const jsPath = path.join(ROOT, 'src/monitor_dashboard_static/dashboard.js');
const htmlPath = path.join(ROOT, 'src/monitor_dashboard_static/index.html');

// dashboard.js 是 IIFE，赋值给 globalThis.PassivbotMonitor；无 document 时导出后 return。
(0, eval)(fs.readFileSync(jsPath, 'utf8'));
const P = globalThis.PassivbotMonitor;
assert.ok(P, 'PassivbotMonitor export missing');

/* ------------------------- DOM 缓存完整性 ------------------------- */

const jsSource = fs.readFileSync(jsPath, 'utf8');
const idsStart = jsSource.indexOf('var ids = [');
const idsEnd = jsSource.indexOf('];', idsStart);
assert.ok(idsStart >= 0 && idsEnd > idsStart, 'cacheElements ids list not found');
const idsBlock = jsSource.slice(idsStart, idsEnd);
const cachedKeys = new Set(
  [...idsBlock.matchAll(/"([^"]+)"/g)].map((m) =>
    m[1].replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
  )
);
const elsRefs = [...jsSource.matchAll(/[^A-Za-z0-9_]els\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
const uncached = [...new Set(elsRefs)].filter((key) => !cachedKeys.has(key));
assert.deepEqual(uncached, [], 'els refs missing from cacheElements ids: ' + uncached.join(', '));

/* ------------------------------- i18n ------------------------------- */

function flatten(obj, prefix) {
  const out = [];
  for (const key of Object.keys(obj)) {
    const value = obj[key];
    const full = prefix ? prefix + '.' + key : key;
    if (value && typeof value === 'object') out.push(...flatten(value, full));
    else out.push(full);
  }
  return out;
}

const html = fs.readFileSync(htmlPath, 'utf8');
const htmlKeys = [...html.matchAll(/data-i18n(?:-placeholder|-aria-label)?="([^"]+)"/g)].map((m) => m[1]);
const en = new Set(flatten(P.TRANSLATIONS.en, ''));
const zh = new Set(flatten(P.TRANSLATIONS['zh-CN'], ''));
for (const key of htmlKeys) {
  assert.ok(en.has(key), 'index.html key missing from en: ' + key);
  assert.ok(zh.has(key), 'index.html key missing from zh-CN: ' + key);
}
// en/zh 仅允许英文复数单数形式（_one）存在差异，其余必须一一对应。
for (const key of en) {
  if (zh.has(key)) continue;
  assert.ok(key.endsWith('_one'), 'en-only key must be a plural singular form: ' + key);
}
for (const key of zh) assert.ok(en.has(key), 'zh-CN-only key: ' + key);

assert.equal(P.translate('en', 'nav.dashboard'), 'Dashboard');
assert.notEqual(P.translate('zh-CN', 'nav.dashboard'), 'nav.dashboard');
assert.equal(P.translate('en', 'does.not.exist'), 'does.not.exist');
assert.equal(P.translate('en', 'pnl.longProfit'), 'Long profit');
assert.equal(P.translate('zh-CN', 'pnl.longLoss'), '多头亏损成交');
assert.equal(P.translate('zh-CN', 'auth.title', { name: 'Passivbot Monitor' }), '登录 Passivbot Monitor');
assert.ok(!P.translate('en', 'auth.title', { name: 'Passivbot Monitor' }).includes('{{'));
// 这四列按净盈亏正负拆分，不得再标注为按订单类型识别的“止损减仓”。
for (const sideKey of ['pnl.longProfit', 'pnl.longLoss', 'pnl.shortProfit', 'pnl.shortLoss']) {
  assert.ok(!P.translate('zh-CN', sideKey).includes('止损'), sideKey + ' must not claim stop-loss');
}
assert.equal(
  P.translate('en', 'bot.botCount', { count: 1 }),
  P.lookupKey('en', 'bot.botCount_one').replace('{{count}}', '1')
);
assert.equal(
  P.translate('en', 'bot.botCount', { count: 5 }),
  P.lookupKey('en', 'bot.botCount_other').replace('{{count}}', '5')
);
assert.ok(!P.translate('en', 'bot.botCount', { count: 5 }).includes('{{'));

assert.equal(P.resolveLanguage('zh-CN', 'en-US'), 'zh-CN');
assert.equal(P.resolveLanguage(undefined, 'zh-Hans'), 'zh-CN');
assert.equal(P.resolveLanguage(undefined, 'de'), 'en');
assert.equal(P.resolveLanguage('nope', 'en'), 'en');

/* ----------------------------- 格式化 ----------------------------- */

assert.equal(P.PLACEHOLDER, '--');
assert.equal(P.isMissing(null), true);
assert.equal(P.isMissing(undefined), true);
assert.equal(P.isMissing(NaN), true);
assert.equal(P.isMissing(0), false);
assert.equal(P.formatPrice(null), '--');
assert.equal(P.formatPrice(123), '123.00');
assert.equal(P.formatPrice(0.5), '0.500000');
assert.equal(P.formatNumber(1.239, 2), '1.24');
assert.equal(P.formatRatioPercent(0.1234), '12.34%');
assert.equal(P.formatRatioPercent(null), '--');
assert.equal(P.formatAgeMs(500), '500ms');
assert.equal(P.formatAgeMs(1500), '1.5s');
assert.equal(P.formatAgeMs(90000), '1.5m');
assert.equal(P.formatAgeMs(null), '--');
assert.equal(P.formatDateOnly(Date.UTC(2026, 0, 2), 'en-US'), '1/2/2026');
assert.equal(P.formatDateOnly(Date.UTC(2026, 0, 2), 'zh-CN'), '2026/1/2');
assert.equal(P.formatSigned(1.5), '+1.50');
assert.equal(P.formatSigned(-1.5), '-1.50');
assert.equal(P.formatSigned(0), '0.00');
assert.equal(P.signedToneClass(1), 'val-pos');
assert.equal(P.signedToneClass(-1), 'val-neg');
assert.equal(P.signedToneClass(0), '');
assert.equal(P.shortSymbol('BTC/USDT:USDT'), 'BTC/USDT');
assert.equal(P.shortSymbol(''), '--');

/* --------------------------- 状态与筛选 --------------------------- */

assert.equal(P.relayStatusOf('active'), 'active');
assert.equal(P.relayStatusOf('stale'), 'stale');
assert.equal(P.relayStatusOf('weird'), 'offline');
assert.equal(P.relayStatusOf(undefined), 'offline');
assert.equal(P.relayHealthAvailable({ status: 'ok' }), true);
assert.equal(P.relayHealthAvailable({ status: 'degraded' }), false);
assert.equal(P.relayHealthAvailable(null), false);
const periodAccount = {
  summary: { net_pnl: 18, last_event_ts: Date.UTC(2026, 1, 15, 12) },
  daily: [
    { period: '2025-12-17', net: 20, cum_net: 20 },
    { period: '2025-12-18', net: 5, cum_net: 25 },
    { period: '2026-02-15', net: 3, cum_net: 28 },
  ],
  weekly: [{ period: '2026-W07', net: 18, cum_net: 18 }],
  monthly: [{ period: '2026-02', net: 18, cum_net: 18 }],
  trailing_60d: {
    gross: 13, fee: -1, net: 12, volume: 500, trades: 2, wins: 1, losses: 1,
    volume_by_quote: { USDT: 400, USDC: 100 },
    pending_pnl_count: 1, synthetic_pnl_count: 0, unrecognized_pnl_count: 0,
  },
};
assert.equal(P.pnlSummaryForPeriod(periodAccount, 'daily').net_pnl, 3);
assert.equal(P.pnlSummaryForPeriod(periodAccount, 'trailing_60d').net_pnl, 12);
assert.equal(P.pnlSummaryForPeriod(periodAccount, 'trailing_60d').volume, 500);
assert.deepEqual(P.pnlSummaryForPeriod(periodAccount, 'trailing_60d').volume_by_quote, { USDT: 400, USDC: 100 });
assert.equal(P.formatVolumeBreakdown(500, { USDT: 400, USDC: 100 }), '500.00 (USDC 100.00 · USDT 400.00)');
assert.equal(P.formatVolumeBreakdown(500, {}), '500.00');
assert.equal(P.pnlSummaryForPeriod(periodAccount, 'trailing_60d').win_rate, 0.5);
assert.deepEqual(P.pnlCurvePointsForPeriod(periodAccount, 'weekly'), [
  { label: '2026-W07', value: 18 },
]);
assert.deepEqual(P.pnlCurvePointsForPeriod(periodAccount, 'daily'), [
  { label: '2025-12-17', value: 20 },
  { label: '2025-12-18', value: 25 },
  { label: '2026-02-15', value: 28 },
]);
assert.deepEqual(P.pnlCurvePointsForPeriod(periodAccount, 'trailing_60d'), [
  { label: '2025-12-17', value: 4 },
  { label: '2025-12-18', value: 9 },
  { label: '2026-02-15', value: 12 },
]);
assert.equal(P.isConnectionStale('connected', 1000, 200000, 120000), true);
assert.equal(P.isConnectionStale('connecting', 1000, 200000, 120000), false);
assert.equal(P.isConnectionStale('connected', null, 200000, 120000), false);

const bots = [
  { exchange: 'binance', user: 'a', relay: { status: 'active' }, payload: { positions: { 'BTC/USDT:USDT': {} } } },
  { exchange: 'bybit', user: 'b', relay: { status: 'stale' }, payload: { market: { 'ETH/USDT:USDT': {} } } },
  { exchange: 'okx', user: 'c', relay: { status: 'offline' }, payload: {} },
];
assert.deepEqual(P.countBotsByStatus(bots), { all: 3, active: 1, stale: 1, offline: 1 });
assert.equal(P.filterBots(bots, '', 'all').length, 3);
assert.equal(P.filterBots(bots, '', 'active').length, 1);
assert.equal(P.filterBots(bots, 'btc', 'all').length, 1);
assert.equal(P.filterBots(bots, 'bybit', 'all').length, 1);
assert.ok(P.botMatchesSearch(bots[0], 'BTC'));
assert.ok(!P.botMatchesSearch(bots[2], 'zzz'));
assert.ok(P.botMatchesSearch(bots[2], ''));

/* ------------------------- 持仓 / 挂单派生 ------------------------- */

const payload = { positions: { 'BTC/USDT:USDT': { long: { size: 1, wallet_exposure: 0.2 }, short: { size: 0 } } } };
assert.deepEqual(P.positionCounts(payload), { long: 1, short: 0 });
assert.equal(P.activePositionRows(payload).length, 1);
assert.equal(P.activePositionRows(payload)[0].pside, 'long');
const orderRows = P.openOrderRows({ open_orders: { 'BTC/USDT:USDT': [{ order_side: 'buy', quantity: 0.5, price: 100 }] } });
assert.equal(orderRows.length, 1);
assert.equal(orderRows[0].side, 'buy');
assert.equal(orderRows[0].qty, 0.5);

/* --------------------------- 快照 / 事件合并 --------------------------- */

const snap = (seq, ts, exchange, user) => ({ type: 'snapshot', seq, ts, exchange, user, payload: {} });
assert.equal(P.isNewerSnapshot(null, snap(1, 10, 'x', 'y')), true);
assert.equal(P.isNewerSnapshot(snap(2, 10, 'x', 'y'), snap(1, 10, 'x', 'y')), false);
assert.equal(P.isNewerSnapshot(snap(1, 10, 'x', 'y'), snap(1, 20, 'x', 'y')), true);
assert.equal(P.isNewerSnapshot(snap(1, 20, 'x', 'y'), snap(1, 10, 'x', 'y')), false);

let map = P.mergeSnapshots(new Map(), snap(5, 100, 'binance', 'a'), 1000);
assert.equal(map.size, 1);
assert.equal(map.get('binance/a').seq, 5);
map = P.mergeSnapshots(map, snap(4, 50, 'binance', 'a'), 1000);
assert.equal(map.get('binance/a').seq, 5, 'stale snapshot must not overwrite newer state');
map = P.mergeSnapshots(map, snap(6, 200, 'bybit', 'b'), 1000);
assert.equal(map.size, 2);
map = P.mergeSnapshots(map, { type: 'snapshot_bundle', ts: 300, bots: [snap(7, 300, 'bybit', 'b')] }, 1000);
assert.equal(map.size, 1, 'bundle must prune bots missing from it');
assert.ok(map.has('bybit/b'));

const key = 'binance/a';
let events = new Map();
events.set(key, P.emptyBotEntry(1000));
const ev = (seq, ts, kind) => ({ type: 'event', seq, ts, kind, exchange: 'binance', user: 'a', symbol: 'BTC/USDT:USDT' });
events = P.mergeEvent(events, ev(1, 10, 'order.executed'));
assert.equal(events.get(key).recentEvents.length, 1);
events = P.mergeEvent(events, ev(1, 10, 'order.executed'));
assert.equal(events.get(key).recentEvents.length, 1, 'duplicate event must be dropped');
events = P.mergeEvent(events, ev(1, 20, 'position.changed'));
assert.equal(events.get(key).recentEvents.length, 1, 'seq regression must be dropped');
events = P.mergeEvent(events, ev(2, 30, 'position.changed'));
assert.equal(events.get(key).recentEvents.length, 2);
assert.equal(events.get(key).seq, 2);
const unknown = events;
assert.equal(P.mergeEvent(events, { type: 'event', seq: 3, ts: 40, kind: 'x', exchange: 'nope', user: 'z' }), unknown);

assert.equal(P.eventKeyOf({ ts: 1, kind: 'k', seq: 2, stream: 's', symbol: 'X' }), '1|k|2|s|X');
assert.equal(P.eventKeyOf({ ts: 1, kind: 'k' }), '1|k|||');
assert.equal(P.botKeyOf({ exchange: 'binance', user: 'a' }), 'binance/a');

/* ------------------------------- 路由 ------------------------------- */

const route = P.routeFromSearch('?bot=binance%2Fa&symbol=BTC%2FUSDT%3AUSDT&q=btc&status=stale');
assert.equal(route.view, 'detail');
assert.equal(route.botKey, 'binance/a');
assert.equal(route.symbol, 'BTC/USDT:USDT');
assert.equal(route.searchTerm, 'btc');
assert.equal(route.statusFilter, 'stale');
assert.equal(P.routeFromSearch('').view, 'overview');
assert.equal(P.routeFromSearch('').statusFilter, 'all');
assert.equal(P.routeFromSearch('?status=bogus').statusFilter, 'all');
assert.equal(P.routeFromSearch('?view=settings&bot=binance%2Fa').view, 'settings');
assert.equal(P.routeQuery({ view: 'overview', botKey: '', symbol: '', searchTerm: '', statusFilter: 'all' }), '');
assert.equal(P.routeQuery({ view: 'settings' }), 'view=settings');
const roundTrip = P.routeFromSearch(
  '?' + P.routeQuery({ view: 'detail', botKey: 'binance/a', symbol: 'BTC/USDT:USDT', searchTerm: 'btc', statusFilter: 'stale' })
);
assert.deepEqual(roundTrip, route);

/* --------------------------- 事件摘要 / HSL --------------------------- */

assert.match(P.hslSummary({}), /^HSL -/);
assert.equal(P.hslScopeStatus({ action: null, tier: 'inactive', availability: 'available' }), 'inactive');
assert.equal(P.hslScopeStatus({ action: null, tier: null, availability: 'unavailable' }), 'unavailable');
const summary = P.summarizeEvent({
  kind: 'hsl.status',
  payload: {
    observation_status: 'current',
    scope_count: 2,
    omitted_scopes: 1,
    scopes: [{ symbol: 'BTC/USDT:USDT', pside: 'long', action: 'normal', raw: 0.1, ema: 0.03 }],
  },
});
assert.match(summary, /BTC\\/USDT:USDT\\/long normal raw 0.1 ema 0.03/);
assert.match(summary, /omitted 1/);

/* --------------------------- 登录请求契约（记住我） --------------------------- */

assert.deepEqual(P.loginPayload('alice', 'pw', true), { username: 'alice', password: 'pw', remember: true });
assert.deepEqual(P.loginPayload('alice', 'pw', false), { username: 'alice', password: 'pw', remember: false });
assert.equal(P.loginPayload('alice', 'pw', 'yes').remember, false, 'only strict booleans opt in');
assert.equal(P.lookupKey('en', 'auth.remember'), 'Remember me (30 days)');
assert.equal(P.lookupKey('zh-CN', 'auth.remember'), '记住我（30 天）');

console.log('dashboard_static_ok');
"""
)


def _run_node(script: str) -> subprocess.CompletedProcess:
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node is required for the dashboard static checks")
    return subprocess.run([node, "-e", script], check=False, capture_output=True, text=True)


def test_dashboard_static_pure_helpers_in_node():
    result = _run_node(_SCRIPT)
    assert result.returncode == 0, result.stderr or result.stdout
    assert "dashboard_static_ok" in result.stdout
