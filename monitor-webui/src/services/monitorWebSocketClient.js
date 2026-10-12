/**
 * Monitor WebSocket Client
 * Manages WebSocket connection to the Passivbot Monitor Relay
 * Features: auto-reconnect with exponential backoff, message dispatching, connection state tracking
 */

const RECONNECT_BASE_DELAY_MS = 1000
const RECONNECT_MAX_DELAY_MS = 30000
const RECONNECT_JITTER_MS = 500

export class MonitorWebSocketClient {
  constructor(url, handlers = {}) {
    this.url = url
    this.handlers = handlers
    this.ws = null
    this.reconnectAttempt = 0
    this.reconnectTimer = null
    this.connectionState = 'disconnected' // disconnected | connecting | connected | reconnecting
    this.listeners = new Set()
    this.lastMessageTs = null
    this.shouldReconnect = true
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) {
      return
    }

    this.connectionState = this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting'
    this.notifyListeners()

    try {
      this.ws = new WebSocket(this.url)
    } catch (err) {
      console.warn('[WS] Failed to create socket:', err)
      this.connectionState = 'disconnected'
      this.notifyListeners()
      this.scheduleReconnect()
      return
    }

    this.ws.onopen = () => {
      this.connectionState = 'connected'
      this.reconnectAttempt = 0
      this.notifyListeners()
      if (this.handlers.onConnected) this.handlers.onConnected()
    }

    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data)
        this.lastMessageTs = Date.now()
        this.dispatchMessage(msg)
      } catch (err) {
        console.warn('[WS] Failed to parse message:', err)
      }
    }

    this.ws.onclose = (event) => {
      this.connectionState = 'disconnected'
      this.notifyListeners()
      if (this.handlers.onDisconnected) this.handlers.onDisconnected(event)
      if (this.shouldReconnect) {
        this.scheduleReconnect()
      }
    }

    this.ws.onerror = (err) => {
      console.error('[WS] Error:', err)
      if (this.handlers.onError) this.handlers.onError(err)
    }
  }

  dispatchMessage(msg) {
    const type = msg.type
    if (type === 'snapshot' || type === 'snapshot_bundle') {
      if (this.handlers.onSnapshot) this.handlers.onSnapshot(msg)
    } else if (type === 'event') {
      if (this.handlers.onEvent) this.handlers.onEvent(msg)
    } else if (type === 'history') {
      if (this.handlers.onHistory) this.handlers.onHistory(msg)
    } else if (type === 'resync_required') {
      // relay 队列溢出时会丢弃消息并要求客户端重新拉取快照
      if (this.handlers.onResyncRequired) this.handlers.onResyncRequired(msg)
    } else {
      if (this.handlers.onUnknown) this.handlers.onUnknown(msg)
    }
    if (this.handlers.onMessage) this.handlers.onMessage(msg)
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return
    const delay = Math.min(
      RECONNECT_BASE_DELAY_MS * Math.pow(2, this.reconnectAttempt),
      RECONNECT_MAX_DELAY_MS
    ) + Math.random() * RECONNECT_JITTER_MS

    this.reconnectAttempt++
    this.connectionState = 'reconnecting'
    this.notifyListeners()

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, delay)
  }

  // 手动重试：取消待执行的重连定时器并立即重建连接
  reconnect() {
    this.shouldReconnect = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.onopen = null
      ws.onmessage = null
      ws.onclose = null
      ws.onerror = null
      try {
        ws.close()
      } catch {
        // 忽略关闭异常，直接重建连接
      }
    }
    this.reconnectAttempt = 0
    this.connect()
  }

  disconnect() {
    this.shouldReconnect = false
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      this.ws.onopen = null
      this.ws.onmessage = null
      this.ws.onclose = null
      this.ws.onerror = null
      this.ws.close()
      this.ws = null
    }
    this.connectionState = 'disconnected'
    this.notifyListeners()
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  notifyListeners() {
    for (const listener of this.listeners) {
      listener(this.connectionState)
    }
  }

  getConnectionState() {
    return this.connectionState
  }

  getLastMessageTs() {
    return this.lastMessageTs
  }
}

export default MonitorWebSocketClient
