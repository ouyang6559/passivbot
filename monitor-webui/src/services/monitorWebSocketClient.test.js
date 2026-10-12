import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MonitorWebSocketClient } from './monitorWebSocketClient'

class FakeWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances = []

  constructor(url) {
    this.url = url
    this.readyState = FakeWebSocket.CONNECTING
    FakeWebSocket.instances.push(this)
  }

  open() {
    this.readyState = FakeWebSocket.OPEN
    this.onopen?.({})
  }

  message(payload) {
    this.onmessage?.({ data: typeof payload === 'string' ? payload : JSON.stringify(payload) })
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.({ code: 1000 })
  }

  // 模拟连接建立失败：直接触发 onclose
  fail() {
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.({ code: 1006 })
  }
}

function createClient(handlers = {}) {
  const client = new MonitorWebSocketClient('ws://127.0.0.1:8765/ws', handlers)
  return client
}

describe('MonitorWebSocketClient', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', FakeWebSocket)
    vi.spyOn(Math, 'random').mockReturnValue(0)
    FakeWebSocket.instances = []
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('连接成功后状态变为 connected 并重置退避计数', () => {
    const onConnected = vi.fn()
    const client = createClient({ onConnected })
    client.connect()

    expect(client.getConnectionState()).toBe('connecting')
    FakeWebSocket.instances.at(-1).open()

    expect(client.getConnectionState()).toBe('connected')
    expect(onConnected).toHaveBeenCalledTimes(1)
    expect(client.reconnectAttempt).toBe(0)
  })

  it('重复 connect 不会创建第二个连接', () => {
    const client = createClient()
    client.connect()
    client.connect()
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('按消息类型分发，未知类型走 onUnknown 兜底', () => {
    const handlers = {
      onSnapshot: vi.fn(),
      onEvent: vi.fn(),
      onHistory: vi.fn(),
      onResyncRequired: vi.fn(),
      onUnknown: vi.fn(),
      onMessage: vi.fn(),
    }
    const client = createClient(handlers)
    client.connect()
    const ws = FakeWebSocket.instances.at(-1)

    ws.message({ type: 'snapshot', exchange: 'binance', user: 'alice' })
    ws.message({ type: 'snapshot_bundle', bots: [] })
    ws.message({ type: 'event', seq: 2 })
    ws.message({ type: 'history', seq: undefined })
    ws.message({ type: 'resync_required', reason: 'subscriber_queue_overflow' })
    ws.message({ type: 'mystery' })

    expect(handlers.onSnapshot).toHaveBeenCalledTimes(2)
    expect(handlers.onEvent).toHaveBeenCalledTimes(1)
    expect(handlers.onHistory).toHaveBeenCalledTimes(1)
    expect(handlers.onResyncRequired).toHaveBeenCalledTimes(1)
    expect(handlers.onUnknown).toHaveBeenCalledWith({ type: 'mystery' })
    expect(handlers.onMessage).toHaveBeenCalledTimes(6)
  })

  it('非 JSON 消息不会中断连接，也不会触发 onMessage', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const handlers = { onMessage: vi.fn() }
    const client = createClient(handlers)
    client.connect()
    const ws = FakeWebSocket.instances.at(-1)

    expect(() => ws.message('<html>not json</html>')).not.toThrow()
    expect(handlers.onMessage).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
    expect(client.getConnectionState()).toBe('connecting')
  })

  it('断线后按指数退避重连并在 30s 封顶', () => {
    const client = createClient()
    client.connect()

    const expectedDelays = [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]
    for (const delay of expectedDelays) {
      const before = FakeWebSocket.instances.length
      FakeWebSocket.instances.at(-1).fail()
      expect(client.getConnectionState()).toBe('reconnecting')

      vi.advanceTimersByTime(delay - 1)
      expect(FakeWebSocket.instances.length).toBe(before)

      vi.advanceTimersByTime(1)
      expect(FakeWebSocket.instances.length).toBe(before + 1)
    }
  })

  it('重连加入随机抖动，避免同时重连', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const client = createClient()
    client.connect()
    FakeWebSocket.instances.at(-1).fail()

    // 抖动为 0.5 * 500ms = 250ms，基础退避 1000ms
    vi.advanceTimersByTime(1249)
    expect(FakeWebSocket.instances).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(FakeWebSocket.instances).toHaveLength(2)
  })

  it('重连成功后再次断线从基础退避重新开始', () => {
    const client = createClient()
    client.connect()
    FakeWebSocket.instances.at(-1).fail()
    vi.advanceTimersByTime(1000)
    FakeWebSocket.instances.at(-1).open()
    expect(client.reconnectAttempt).toBe(0)

    FakeWebSocket.instances.at(-1).fail()
    const before = FakeWebSocket.instances.length
    vi.advanceTimersByTime(999)
    expect(FakeWebSocket.instances.length).toBe(before)
    vi.advanceTimersByTime(1)
    expect(FakeWebSocket.instances.length).toBe(before + 1)
  })

  it('disconnect 取消待执行的重连且不再重建连接', () => {
    const client = createClient()
    client.connect()
    FakeWebSocket.instances.at(-1).fail()

    client.disconnect()
    expect(client.getConnectionState()).toBe('disconnected')

    vi.advanceTimersByTime(120000)
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('手动 reconnect 立即重建连接并重置退避', () => {
    const client = createClient()
    client.connect()
    FakeWebSocket.instances.at(-1).fail()
    vi.advanceTimersByTime(1000)
    FakeWebSocket.instances.at(-1).fail()
    expect(client.reconnectAttempt).toBe(2)

    client.reconnect()
    expect(FakeWebSocket.instances).toHaveLength(3)
    expect(client.reconnectAttempt).toBe(0)

    FakeWebSocket.instances.at(-1).fail()
    const before = FakeWebSocket.instances.length
    vi.advanceTimersByTime(999)
    expect(FakeWebSocket.instances.length).toBe(before)
    vi.advanceTimersByTime(1)
    expect(FakeWebSocket.instances.length).toBe(before + 1)
  })

  it('订阅者收到状态变化，退订后不再收到', () => {
    const client = createClient()
    const listener = vi.fn()
    const unsubscribe = client.subscribe(listener)

    client.connect()
    expect(listener).toHaveBeenLastCalledWith('connecting')

    FakeWebSocket.instances.at(-1).open()
    expect(listener).toHaveBeenLastCalledWith('connected')

    unsubscribe()
    client.disconnect()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('记录最后一条消息时间', () => {
    const client = createClient()
    client.connect()
    expect(client.getLastMessageTs()).toBeNull()

    FakeWebSocket.instances.at(-1).message({ type: 'snapshot' })
    expect(client.getLastMessageTs).not.toBeNull()
  })
})