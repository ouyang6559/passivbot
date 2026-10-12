import { createContext, useContext } from 'react'

export const MonitorContext = createContext(null)

export const MAX_RECENT_EVENTS = 60

export const initialState = {
  bots: new Map(),
  connectionState: 'connecting',
  lastUpdateTs: null,
  snapshotLoading: true,
  snapshotError: false,
}

export function botKeyOf(message) {
  return `${message.exchange}/${message.user}`
}

// 事件去重键：history 消息没有 seq，用 ts/kind/stream/symbol 组合判定重复
export function eventKeyOf(message) {
  return [message.ts, message.kind, message.seq ?? '', message.stream ?? '', message.symbol ?? ''].join('|')
}

function seqOf(message) {
  return Number(message?.seq) || 0
}

function tsOf(message) {
  return Number(message?.ts) || 0
}

// 仅接受更新的快照，避免 HTTP 旧快照覆盖 WS 新数据（竞态）
export function isNewerSnapshot(existing, incoming) {
  if (!existing) return true
  const existingSeq = seqOf(existing)
  const incomingSeq = seqOf(incoming)
  if (existingSeq !== incomingSeq) return incomingSeq > existingSeq
  return tsOf(incoming) >= tsOf(existing)
}

function appendEvent(bot, message) {
  const events = bot.recentEvents || []
  const key = eventKeyOf(message)
  if (events.some((event) => eventKeyOf(event) === key)) return null
  const nextEvents = [message, ...events].slice(0, MAX_RECENT_EVENTS)
  const seq = seqOf(message)
  return { ...bot, seq: seq > 0 ? seq : bot.seq, recentEvents: nextEvents }
}

export function reducer(state, action) {
  switch (action.type) {
    case 'SNAPSHOT_BUNDLE': {
      const message = action.payload
      const incomingBots = message.bots || []
      const bundleTs = tsOf(message)
      const bundleKeys = new Set(incomingBots.map(botKeyOf))
      const nextBots = new Map()
      for (const [key, bot] of state.bots) {
        // 保留 bundle 未包含、但比 bundle 更新的 WS 快照；其余视为已过期
        if (!bundleKeys.has(key) && tsOf(bot) < bundleTs) continue
        nextBots.set(key, bot)
      }
      for (const bot of incomingBots) {
        const key = botKeyOf(bot)
        const existing = nextBots.get(key)
        if (!isNewerSnapshot(existing, bot)) continue
        nextBots.set(key, { ...bot, recentEvents: existing?.recentEvents || [] })
      }
      return { ...state, bots: nextBots, lastUpdateTs: Date.now(), snapshotLoading: false, snapshotError: false }
    }
    case 'SNAPSHOT': {
      const bot = action.payload
      const key = botKeyOf(bot)
      const existing = state.bots.get(key)
      if (!isNewerSnapshot(existing, bot)) return state
      const nextBots = new Map(state.bots)
      nextBots.set(key, { ...bot, recentEvents: existing?.recentEvents || [] })
      return { ...state, bots: nextBots, lastUpdateTs: Date.now(), snapshotLoading: false, snapshotError: false }
    }
    case 'APPEND_EVENT': {
      const message = action.payload
      const key = botKeyOf(message)
      const bot = state.bots.get(key)
      if (!bot) return state
      const seq = seqOf(message)
      const botSeq = seqOf(bot)
      // 过期或重复事件：seq 不大于该 bot 已见的最大 seq
      if (seq > 0 && botSeq > 0 && seq <= botSeq) return state
      const nextBot = appendEvent(bot, message)
      if (!nextBot) return state
      const nextBots = new Map(state.bots)
      nextBots.set(key, nextBot)
      return { ...state, bots: nextBots, lastUpdateTs: Date.now() }
    }
    case 'SET_CONNECTION_STATE':
      return { ...state, connectionState: action.payload }
    case 'SET_LAST_UPDATE':
      return { ...state, lastUpdateTs: action.payload }
    case 'SNAPSHOT_FAILED':
      return { ...state, snapshotLoading: false, snapshotError: true }
    default:
      return state
  }
}

export function useMonitor() {
  const context = useContext(MonitorContext)
  if (!context) throw new Error('useMonitor must be used within MonitorProvider')
  return context
}
