import { describe, expect, it } from 'vitest'
import { STALE_HINT_MS, isConnectionStale, relayStatusOf } from './status'

describe('relayStatusOf', () => {
  it('透传 relay 上报的已知状态', () => {
    expect(relayStatusOf('active')).toBe('active')
    expect(relayStatusOf('stale')).toBe('stale')
    expect(relayStatusOf('offline')).toBe('offline')
  })

  it('未知或缺失状态回退为 offline，避免误报活跃', () => {
    expect(relayStatusOf(undefined)).toBe('offline')
    expect(relayStatusOf(null)).toBe('offline')
    expect(relayStatusOf('weird')).toBe('offline')
  })
})

describe('isConnectionStale', () => {
  const now = 1000000

  it('仅在已连接且超过阈值未更新时为 true', () => {
    expect(isConnectionStale('connected', now - STALE_HINT_MS - 1, now)).toBe(true)
  })

  it('阈值边界不判定为 stale', () => {
    expect(isConnectionStale('connected', now - STALE_HINT_MS, now)).toBe(false)
    expect(isConnectionStale('connected', now, now)).toBe(false)
  })

  it('未连接或没有更新时间时不为 true', () => {
    expect(isConnectionStale('connecting', now - STALE_HINT_MS - 1, now)).toBe(false)
    expect(isConnectionStale('reconnecting', now - STALE_HINT_MS - 1, now)).toBe(false)
    expect(isConnectionStale('disconnected', now - STALE_HINT_MS - 1, now)).toBe(false)
    expect(isConnectionStale('connected', null, now)).toBe(false)
  })

  it('支持自定义阈值', () => {
    expect(isConnectionStale('connected', now - 5000, now, 1000)).toBe(true)
  })
})