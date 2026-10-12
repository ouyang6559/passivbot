// 已连接但超过该时长未收到任何更新时，视为数据可能已过期
export const STALE_HINT_MS = 120000

// relay 上报的 bot 状态映射：未知状态按 offline 处理，避免误报为活跃
export function relayStatusOf(relayStatus) {
  if (relayStatus === 'active' || relayStatus === 'stale') return relayStatus
  return 'offline'
}

export function isConnectionStale(connectionState, lastUpdateTs, now, thresholdMs = STALE_HINT_MS) {
  return connectionState === 'connected'
    && lastUpdateTs != null
    && now - lastUpdateTs > thresholdMs
}