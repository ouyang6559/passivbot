import { describe, expect, it } from 'vitest'
import {
  MAX_RECENT_EVENTS,
  botKeyOf,
  initialState,
  isNewerSnapshot,
  reducer,
} from './monitorState'

function bot(exchange = 'binance', user = 'alice', seq = 1, ts = 1000) {
  return { exchange, user, seq, ts, relay: { status: 'active' }, payload: {} }
}

function stateWith(...bots) {
  const map = new Map()
  for (const item of bots) map.set(botKeyOf(item), item)
  return { ...initialState, bots: map }
}

function event(botRef, seq, ts, extra = {}) {
  return { exchange: botRef.exchange, user: botRef.user, seq, ts, kind: 'order', ...extra }
}

describe('isNewerSnapshot', () => {
  it('没有既有快照时接受新快照', () => {
    expect(isNewerSnapshot(undefined, bot())).toBe(true)
  })

  it('以 seq 为主判定新旧', () => {
    expect(isNewerSnapshot(bot('binance', 'alice', 3), bot('binance', 'alice', 5))).toBe(true)
    expect(isNewerSnapshot(bot('binance', 'alice', 5), bot('binance', 'alice', 3))).toBe(false)
  })

  it('seq 相同时以 ts 判定，ts 不新则拒绝', () => {
    expect(isNewerSnapshot(bot('binance', 'alice', 3, 1000), bot('binance', 'alice', 3, 1000))).toBe(true)
    expect(isNewerSnapshot(bot('binance', 'alice', 3, 2000), bot('binance', 'alice', 3, 1500))).toBe(false)
  })
})

describe('SNAPSHOT', () => {
  it('新增 bot 并初始化 recentEvents', () => {
    const next = reducer(initialState, { type: 'SNAPSHOT', payload: bot() })
    expect(next.bots.size).toBe(1)
    expect(next.bots.get('binance/alice').recentEvents).toEqual([])
    expect(next.lastUpdateTs).not.toBeNull()
  })

  it('丢弃比既有快照更旧的快照并保持 state 引用不变', () => {
    const state = stateWith(bot('binance', 'alice', 7))
    expect(reducer(state, { type: 'SNAPSHOT', payload: bot('binance', 'alice', 4) })).toBe(state)
  })

  it('接受更新的快照且保留已缓存的事件', () => {
    const state = stateWith({ ...bot('binance', 'alice', 1), recentEvents: [{ seq: 1 }] })
    const next = reducer(state, { type: 'SNAPSHOT', payload: bot('binance', 'alice', 2) })
    expect(next.bots.get('binance/alice').seq).toBe(2)
    expect(next.bots.get('binance/alice').recentEvents).toEqual([{ seq: 1 }])
  })
})

describe('SNAPSHOT_BUNDLE', () => {
  it('移除 bundle 未包含且已过期的 bot', () => {
    const state = stateWith(bot('binance', 'alice', 1, 500), bot('binance', 'bob', 2, 500))
    const next = reducer(state, {
      type: 'SNAPSHOT_BUNDLE',
      payload: { type: 'snapshot_bundle', ts: 1000, bots: [bot('binance', 'alice', 3, 1000)] },
    })
    expect([...next.bots.keys()]).toEqual(['binance/alice'])
    expect(next.bots.get('binance/alice').seq).toBe(3)
  })

  it('保留 bundle 未包含但比 bundle 更新的 WS 快照', () => {
    const state = stateWith(bot('binance', 'bob', 9, 5000))
    const next = reducer(state, {
      type: 'SNAPSHOT_BUNDLE',
      payload: { type: 'snapshot_bundle', ts: 1000, bots: [bot('binance', 'alice', 1, 1000)] },
    })
    expect([...next.bots.keys()].sort()).toEqual(['binance/alice', 'binance/bob'])
  })

  it('旧 bundle 不覆盖更新的 WS 快照（HTTP/WS 竞态）', () => {
    const state = stateWith({ ...bot('binance', 'alice', 10, 2000), recentEvents: [{ seq: 9 }] })
    const next = reducer(state, {
      type: 'SNAPSHOT_BUNDLE',
      payload: { type: 'snapshot_bundle', ts: 2000, bots: [bot('binance', 'alice', 8, 1500)] },
    })
    const stored = next.bots.get('binance/alice')
    expect(stored.seq).toBe(10)
    expect(stored.recentEvents).toEqual([{ seq: 9 }])
  })
})

describe('APPEND_EVENT', () => {
  it('忽略未知 bot 的事件', () => {
    const state = stateWith(bot('binance', 'alice'))
    expect(reducer(state, { type: 'APPEND_EVENT', payload: event(bot('binance', 'carol'), 2, 2000) })).toBe(state)
  })

  it('丢弃 seq 不大于 bot 当前 seq 的迟到事件', () => {
    const state = stateWith(bot('binance', 'alice', 5))
    const stale = event(bot(), 4, 9999)
    expect(reducer(state, { type: 'APPEND_EVENT', payload: stale })).toBe(state)
    const duplicateSeq = event(bot(), 5, 9999)
    expect(reducer(state, { type: 'APPEND_EVENT', payload: duplicateSeq })).toBe(state)
  })

  it('新事件插到最前并更新 bot seq', () => {
    const state = stateWith(bot('binance', 'alice', 5))
    const next = reducer(state, { type: 'APPEND_EVENT', payload: event(bot(), 6, 2000) })
    const stored = next.bots.get('binance/alice')
    expect(stored.seq).toBe(6)
    expect(stored.recentEvents).toHaveLength(1)
    expect(stored.recentEvents[0].seq).toBe(6)
  })

  it('按 ts/kind/stream/symbol 组合去重，history 事件同样生效', () => {
    const state = stateWith(bot('binance', 'alice', 5))
    const historyEvent = { ...event(bot(), 0, 1000), seq: undefined }
    const once = reducer(state, { type: 'APPEND_EVENT', payload: historyEvent })
    const twice = reducer(once, { type: 'APPEND_EVENT', payload: { ...historyEvent } })
    expect(twice).toBe(once)
    expect(once.bots.get('binance/alice').recentEvents).toHaveLength(1)
  })

  it('recentEvents 只保留最近 MAX_RECENT_EVENTS 条', () => {
    let state = stateWith(bot('binance', 'alice', 0))
    for (let seq = 1; seq <= MAX_RECENT_EVENTS + 10; seq++) {
      state = reducer(state, { type: 'APPEND_EVENT', payload: event(bot(), seq, 1000 + seq) })
    }
    const stored = state.bots.get('binance/alice')
    expect(stored.recentEvents).toHaveLength(MAX_RECENT_EVENTS)
    expect(stored.recentEvents[0].seq).toBe(MAX_RECENT_EVENTS + 10)
    expect(stored.recentEvents.at(-1).seq).toBe(11)
  })
})

describe('连接状态与未知动作', () => {
  it('记录连接状态与最后更新时间', () => {
    const connected = reducer(initialState, { type: 'SET_CONNECTION_STATE', payload: 'connected' })
    expect(connected.connectionState).toBe('connected')
    expect(reducer(connected, { type: 'SET_LAST_UPDATE', payload: 42 }).lastUpdateTs).toBe(42)
  })

  it('未知动作原样返回 state', () => {
    expect(reducer(initialState, { type: 'NOPE' })).toBe(initialState)
  })

  it('快照失败状态可见，成功快照会清除错误', () => {
    const failed = reducer(initialState, { type: 'SNAPSHOT_FAILED' })
    expect(failed.snapshotLoading).toBe(false)
    expect(failed.snapshotError).toBe(true)

    const recovered = reducer(failed, { type: 'SNAPSHOT', payload: bot() })
    expect(recovered.snapshotError).toBe(false)
    expect(recovered.snapshotLoading).toBe(false)
  })
})
