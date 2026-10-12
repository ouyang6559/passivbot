import React, { useCallback, useEffect, useReducer, useRef } from 'react'
import { httpClient } from '../services/monitorHttpClient'
import { MonitorWebSocketClient } from '../services/monitorWebSocketClient'
import { initialState, MonitorContext, reducer } from './monitorState'

export function MonitorProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const wsClientRef = useRef(null)

  // 重新拉取全量快照：用于首次加载、重连成功与 resync_required
  const refreshSnapshot = useCallback(async () => {
    try {
      const bundle = await httpClient.fetchSnapshot()
      dispatch({ type: 'SNAPSHOT_BUNDLE', payload: bundle })
    } catch (err) {
      console.warn('[monitor] snapshot refresh failed:', err)
      dispatch({ type: 'SNAPSHOT_FAILED' })
    }
  }, [])

  useEffect(() => {
    const wsUrl = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`

    const wsClient = new MonitorWebSocketClient(wsUrl, {
      onSnapshot: (message) => dispatch({
        type: message.type === 'snapshot_bundle' ? 'SNAPSHOT_BUNDLE' : 'SNAPSHOT',
        payload: message,
      }),
      onEvent: (message) => dispatch({ type: 'APPEND_EVENT', payload: message }),
      onHistory: (message) => dispatch({ type: 'APPEND_EVENT', payload: message }),
      // 队列溢出会丢失消息，必须重拉快照
      onResyncRequired: () => refreshSnapshot(),
      // 首次连接与每次重连成功后重新同步快照，补齐断线期间的状态变化
      onConnected: () => refreshSnapshot(),
      onUnknown: (message) => console.debug('[monitor] ignoring unknown message type:', message?.type),
    })

    wsClientRef.current = wsClient
    const unsubscribe = wsClient.subscribe((connectionState) => {
      dispatch({ type: 'SET_CONNECTION_STATE', payload: connectionState })
    })

    wsClient.connect()
    refreshSnapshot()

    return () => {
      unsubscribe()
      wsClientRef.current = null
      wsClient.disconnect()
    }
  }, [refreshSnapshot])

  // 手动重试：立即重建 WebSocket 连接并刷新快照
  const reconnect = useCallback(() => {
    wsClientRef.current?.reconnect()
    refreshSnapshot()
  }, [refreshSnapshot])

  return (
    <MonitorContext.Provider value={{ ...state, reconnect }}>
      {children}
    </MonitorContext.Provider>
  )
}

export default MonitorProvider
