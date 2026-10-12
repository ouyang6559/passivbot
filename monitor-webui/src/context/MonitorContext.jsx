import React, { createContext, useContext, useReducer, useEffect, useCallback } from 'react'
import { httpClient } from '../services/monitorHttpClient'
import { MonitorWebSocketClient } from '../services/monitorWebSocketClient'

const MonitorContext = createContext(null)

const initialState = {
  bots: new Map(),
  focusedBotKey: null,
  connectionState: 'disconnected',
  lastUpdateTs: null,
  health: null,
  error: null,
}

function reducer(state, action) {
  switch (action.type) {
    case 'SET_BOTS':
      return { ...state, bots: new Map(action.payload) }
    case 'UPDATE_BOT': {
      const newBots = new Map(state.bots)
      newBots.set(action.payload.key, action.payload.data)
      return { ...state, bots: newBots }
    }
    case 'SET_FOCUSED_BOT':
      return { ...state, focusedBotKey: action.payload }
    case 'SET_CONNECTION_STATE':
      return { ...state, connectionState: action.payload }
    case 'SET_LAST_UPDATE':
      return { ...state, lastUpdateTs: action.payload }
    case 'SET_HEALTH':
      return { ...state, health: action.payload }
    case 'SET_ERROR':
      return { ...state, error: action.payload }
    default:
      return state
  }
}

export function MonitorProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState)

  const handleSnapshot = useCallback((msg) => {
    if (msg.type === 'snapshot_bundle') {
      const newBots = new Map()
      for (const bot of msg.bots) {
        const key = `${bot.exchange}/${bot.user}`
        newBots.set(key, bot)
      }
      dispatch({ type: 'SET_BOTS', payload: newBots })
    } else if (msg.type === 'snapshot') {
      const key = `${msg.exchange}/${msg.user}`
      dispatch({ type: 'UPDATE_BOT', payload: { key, data: msg } })
    }
    dispatch({ type: 'SET_LAST_UPDATE', payload: Date.now() })
  }, [])

  const handleEvent = useCallback((msg) => {
    const key = `${msg.exchange}/${msg.user}`
    const bot = state.bots.get(key)
    if (bot) {
      const events = bot.recentEvents || []
      const newEvents = [msg, ...events].slice(0, 60)
      dispatch({
        type: 'UPDATE_BOT',
        payload: { key, data: { ...bot, recentEvents: newEvents } }
      })
    }
  }, [state.bots])

  useEffect(() => {
    const wsUrl = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`
    
    const wsClient = new MonitorWebSocketClient(wsUrl, {
      onSnapshot: handleSnapshot,
      onEvent: handleEvent,
      onConnected: () => dispatch({ type: 'SET_CONNECTION_STATE', payload: 'connected' }),
      onDisconnected: () => dispatch({ type: 'SET_CONNECTION_STATE', payload: 'disconnected' }),
    })

    wsClient.connect()

    httpClient.fetchHealth()
      .then(health => dispatch({ type: 'SET_HEALTH', payload: health }))
      .catch(err => dispatch({ type: 'SET_ERROR', payload: err.message }))

    httpClient.fetchSnapshot()
      .then(snapshot => handleSnapshot(snapshot))
      .catch(err => dispatch({ type: 'SET_ERROR', payload: err.message }))

    return () => wsClient.disconnect()
  }, [handleSnapshot, handleEvent])

  const setFocusedBot = useCallback((botKey) => {
    dispatch({ type: 'SET_FOCUSED_BOT', payload: botKey })
  }, [])

  return (
    <MonitorContext.Provider value={{ ...state, setFocusedBot }}>
      {children}
    </MonitorContext.Provider>
  )
}

export function useMonitor() {
  const context = useContext(MonitorContext)
  if (!context) throw new Error('useMonitor must be used within MonitorProvider')
  return context
}

export default MonitorContext
