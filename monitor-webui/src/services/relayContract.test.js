import { afterEach, describe, expect, it, vi } from 'vitest'
import MonitorHttpClient from './monitorHttpClient'
import { MonitorWebSocketClient } from './monitorWebSocketClient'
import {
  MAX_RECENT_EVENTS,
  initialState,
  reducer,
} from '../context/monitorState'

/**
 * Relay 契约测试
 *
 * 样例结构取自 relay 只读接口的既有契约（见 docs/monitor-api-contract.md），
 * 其中的交易所、账号、权益数值均为脱敏后的合成数据，与真实账户无关。
 */

const SNAPSHOT_TS = 1_750_000_000_000

function snapshotEnvelope({ seq, ts, user = 'fake_01', equity = 1000.5 }) {
  return {
    type: 'snapshot',
    seq,
    ts,
    exchange: 'fake',
    user,
    relay: { status: 'active', stale_after_ms: 90000 },
    payload: {
      schema_version: 1,
      meta: { exchange: 'fake', user, snapshot_ts_ms: ts, seq },
      account: { equity, balance: 1001.25 },
      positions: [],
      open_orders: [],
      health: { uptime_ms: 3600_000, loop_ms: 1500 },
      trailing: {},
      unstuck: { sides: { long: { status: 'ok' }, short: { status: 'ok' } } },
      market: {},
      recent: { orders: [], ticks: [] },
    },
  }
}

function eventEnvelope({ seq, ts, symbol = 'XMR/USDT:USDT', kind = 'position_changed' }) {
  return {
    type: 'event',
    seq,
    ts,
    kind,
    exchange: 'fake',
    user: 'fake_01',
    tags: ['position'],
    payload: { symbol, pside: 'long' },
  }
}

// history 消息按契约不带 seq，只能靠组合键去重
function historyEnvelope({ ts, symbol = 'XMR/USDT:USDT', stream = 'ticks' }) {
  return {
    type: 'history',
    ts,
    kind: 'price_tick',
    stream,
    symbol,
    exchange: 'fake',
    user: 'fake_01',
    payload: { price: 123.45, age: 1500 },
  }
}

const RECORDED_BUNDLE = {
  type: 'snapshot_bundle',
  ts: SNAPSHOT_TS,
  count: 2,
  active_count: 1,
  stale_count: 1,
  bots: [
    snapshotEnvelope({ seq: 42, ts: SNAPSHOT_TS }),
    // 缺失权益的机器人：契约要求保留 null，不得补零
    { ...snapshotEnvelope({ seq: 7, ts: SNAPSHOT_TS - 1000, user: 'fake_02' }), relay: { status: 'stale' } },
  ],
}
RECORDED_BUNDLE.bots[1].payload.account.equity = null

function dispatch(state, action) {
  return reducer(state, action)
}

describe('relay 契约：HTTP 快照', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('/snapshot 返回的 bundle 可直接喂给状态机并建立条目', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => RECORDED_BUNDLE,
    })))

    const bundle = await new MonitorHttpClient().fetchSnapshot()
    const state = dispatch(initialState, { type: 'SNAPSHOT_BUNDLE', payload: bundle })

    expect([...state.bots.keys()]).toEqual(['fake/fake_01', 'fake/fake_02'])
    expect(state.bots.get('fake/fake_01').seq).toBe(42)
    expect(state.bots.get('fake/fake_01').relay.status).toBe('active')
    expect(state.bots.get('fake/fake_02').relay.status).toBe('stale')
  })

  it('契约里的缺失字段保持 null，不被改写为零值', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => RECORDED_BUNDLE,
    })))

    const bundle = await new MonitorHttpClient().fetchSnapshot()
    const state = dispatch(initialState, { type: 'SNAPSHOT_BUNDLE', payload: bundle })

    expect(state.bots.get('fake/fake_02').payload.account.equity).toBeNull()
  })

  it('HTTP 非 2xx 时抛出错误，交由上层展示不可用状态', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })))
    await expect(new MonitorHttpClient().fetchSnapshot()).rejects.toThrow('503')
  })
})

describe('relay 契约：WebSocket 消息分发', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('录制消息按类型进入对应 handler，未知类型走兜底', () => {
    const handlers = {
      onSnapshot: vi.fn(),
      onEvent: vi.fn(),
      onHistory: vi.fn(),
      onResyncRequired: vi.fn(),
      onUnknown: vi.fn(),
    }
    const client = new MonitorWebSocketClient('ws://127.0.0.1:8765/ws', handlers)

    client.dispatchMessage(RECORDED_BUNDLE)
    client.dispatchMessage(snapshotEnvelope({ seq: 43, ts: SNAPSHOT_TS + 1000 }))
    client.dispatchMessage(eventEnvelope({ seq: 44, ts: SNAPSHOT_TS + 2000 }))
    client.dispatchMessage(historyEnvelope({ ts: SNAPSHOT_TS + 2500 }))
    client.dispatchMessage({ type: 'resync_required', reason: 'subscriber_queue_overflow' })
    client.dispatchMessage({ type: 'future_message_type', payload: {} })

    expect(handlers.onSnapshot).toHaveBeenCalledTimes(2)
    expect(handlers.onEvent).toHaveBeenCalledTimes(1)
    expect(handlers.onHistory).toHaveBeenCalledTimes(1)
    expect(handlers.onResyncRequired).toHaveBeenCalledWith({
      type: 'resync_required',
      reason: 'subscriber_queue_overflow',
    })
    expect(handlers.onUnknown).toHaveBeenCalledWith({ type: 'future_message_type', payload: {} })
  })

  it('原始 ndjson 行经 socket 解析进入 handler，截断行只告警不抛错', () => {
    class FakeWebSocket {
      static CONNECTING = 0
      static OPEN = 1
      constructor(url) {
        this.url = url
        this.readyState = FakeWebSocket.CONNECTING
      }
      open() {
        this.readyState = FakeWebSocket.OPEN
        this.onopen?.({})
      }
      line(text) {
        this.onmessage?.({ data: text })
      }
      close() {
        this.readyState = 3
        this.onclose?.({ code: 1000 })
      }
    }
    vi.stubGlobal('WebSocket', FakeWebSocket)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const handlers = { onSnapshot: vi.fn(), onMessage: vi.fn() }
    const client = new MonitorWebSocketClient('ws://127.0.0.1:8765/ws', handlers)
    client.connect()
    const socket = client.ws
    socket.open()

    socket.line(JSON.stringify(snapshotEnvelope({ seq: 43, ts: SNAPSHOT_TS + 1000 })))
    expect(handlers.onSnapshot).toHaveBeenCalledTimes(1)
    expect(client.getConnectionState()).toBe('connected')

    // relay 写入中途被截断时只记录告警，连接与后续消息都不受影响
    expect(() => socket.line('{"type":"snapshot","seq":44')).not.toThrow()
    expect(handlers.onSnapshot).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalled()

    socket.line(JSON.stringify(eventEnvelope({ seq: 45, ts: SNAPSHOT_TS + 3000 })))
    expect(client.getConnectionState()).toBe('connected')
    expect(handlers.onMessage).toHaveBeenCalledTimes(2)
  })
})

describe('relay 契约：状态合并规则', () => {
  it('较旧的 HTTP 快照不会覆盖更新的 WS 快照', () => {
    let state = dispatch(initialState, {
      type: 'SNAPSHOT',
      payload: snapshotEnvelope({ seq: 42, ts: SNAPSHOT_TS }),
    })

    state = dispatch(state, {
      type: 'SNAPSHOT_BUNDLE',
      payload: {
        ...RECORDED_BUNDLE,
        bots: [snapshotEnvelope({ seq: 40, ts: SNAPSHOT_TS + 5000 })],
      },
    })
    expect(state.bots.get('fake/fake_01').seq).toBe(42)

    // 更新的快照仍然会覆盖
    state = dispatch(state, {
      type: 'SNAPSHOT_BUNDLE',
      payload: { ...RECORDED_BUNDLE, bots: [snapshotEnvelope({ seq: 43, ts: SNAPSHOT_TS + 1000 })] },
    })
    expect(state.bots.get('fake/fake_01').seq).toBe(43)
  })

  it('bundle 未包含但更新的 WS 机器人会被保留', () => {
    let state = dispatch(initialState, {
      type: 'SNAPSHOT',
      payload: snapshotEnvelope({ seq: 99, ts: SNAPSHOT_TS + 10_000, user: 'fake_03' }),
    })
    state = dispatch(state, { type: 'SNAPSHOT_BUNDLE', payload: RECORDED_BUNDLE })

    expect(state.bots.has('fake/fake_03')).toBe(true)
    expect(state.bots.get('fake/fake_02').payload.account.equity).toBeNull()
  })

  it('重复与乱序事件被忽略，新事件入列且最新在前', () => {
    let state = dispatch(initialState, {
      type: 'SNAPSHOT',
      payload: snapshotEnvelope({ seq: 42, ts: SNAPSHOT_TS }),
    })
    // seq 与快照共用同一单调序列，事件 seq 必须大于快照 seq 才会被接纳
    const first = eventEnvelope({ seq: 43, ts: SNAPSHOT_TS + 1000 })

    state = dispatch(state, { type: 'APPEND_EVENT', payload: first })
    state = dispatch(state, { type: 'APPEND_EVENT', payload: first })
    state = dispatch(state, { type: 'APPEND_EVENT', payload: eventEnvelope({ seq: 42, ts: SNAPSHOT_TS + 900 }) })
    expect(state.bots.get('fake/fake_01').recentEvents).toHaveLength(1)

    state = dispatch(state, { type: 'APPEND_EVENT', payload: eventEnvelope({ seq: 44, ts: SNAPSHOT_TS + 2000 }) })
    const events = state.bots.get('fake/fake_01').recentEvents
    expect(events.map((event) => event.seq)).toEqual([44, 43])
  })

  it('history 无 seq 时按 ts/kind/stream/symbol 组合键去重', () => {
    let state = dispatch(initialState, {
      type: 'SNAPSHOT',
      payload: snapshotEnvelope({ seq: 42, ts: SNAPSHOT_TS }),
    })
    const tick = historyEnvelope({ ts: SNAPSHOT_TS + 3000 })

    state = dispatch(state, { type: 'APPEND_EVENT', payload: tick })
    state = dispatch(state, { type: 'APPEND_EVENT', payload: { ...tick } })
    expect(state.bots.get('fake/fake_01').recentEvents).toHaveLength(1)

    state = dispatch(state, {
      type: 'APPEND_EVENT',
      payload: historyEnvelope({ ts: SNAPSHOT_TS + 3000, symbol: 'DOGE/USDT:USDT' }),
    })
    expect(state.bots.get('fake/fake_01').recentEvents).toHaveLength(2)
  })

  it('事件按机器人隔离，不会串到其它账号', () => {
    let state = dispatch(initialState, {
      type: 'SNAPSHOT_BUNDLE',
      payload: RECORDED_BUNDLE,
    })
    state = dispatch(state, {
      type: 'APPEND_EVENT',
      payload: eventEnvelope({ seq: 43, ts: SNAPSHOT_TS + 1000 }),
    })

    expect(state.bots.get('fake/fake_01').recentEvents).toHaveLength(1)
    expect(state.bots.get('fake/fake_02').recentEvents ?? []).toHaveLength(0)
  })

  it('事件列表长度受上限约束，内存不会无限增长', () => {
    let state = dispatch(initialState, {
      type: 'SNAPSHOT',
      payload: snapshotEnvelope({ seq: 0, ts: SNAPSHOT_TS }),
    })
    for (let i = 1; i <= MAX_RECENT_EVENTS + 10; i += 1) {
      state = dispatch(state, {
        type: 'APPEND_EVENT',
        payload: eventEnvelope({ seq: i, ts: SNAPSHOT_TS + i * 1000 }),
      })
    }

    const events = state.bots.get('fake/fake_01').recentEvents
    expect(events).toHaveLength(MAX_RECENT_EVENTS)
    expect(events[0].seq).toBe(MAX_RECENT_EVENTS + 10)
    expect(events.at(-1).seq).toBe(11)
  })
})