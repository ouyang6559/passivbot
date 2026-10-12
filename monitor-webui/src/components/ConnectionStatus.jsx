import React from 'react'
import { useTranslation } from 'react-i18next'
import { useMonitor } from '../context/monitorState'
import { useNow } from '../hooks/useNow'

// 已连接但超过该时长未收到任何更新时，提示数据可能已过期
const STALE_HINT_MS = 120000

export default function ConnectionStatus() {
  const { t } = useTranslation()
  const { connectionState, lastUpdateTs, reconnect } = useMonitor()
  const now = useNow()

  const isStale = connectionState === 'connected'
    && lastUpdateTs != null
    && now - lastUpdateTs > STALE_HINT_MS

  const getStatusConfig = () => {
    switch (connectionState) {
      case 'connected':
        if (isStale) {
          return {
            color: 'var(--warning)',
            bgColor: 'rgba(164, 107, 8, 0.1)',
            text: t('connection.staleHint'),
            pulse: false,
          }
        }
        return {
          color: 'var(--success)',
          bgColor: 'rgba(46, 106, 69, 0.1)',
          text: t('connection.wsConnected'),
          pulse: true,
        }
      case 'connecting':
      case 'reconnecting':
        return {
          color: 'var(--warning)',
          bgColor: 'rgba(164, 107, 8, 0.1)',
          text: t('connection.reconnecting'),
          pulse: true,
        }
      case 'disconnected':
        return {
          color: 'var(--error)',
          bgColor: 'rgba(159, 47, 33, 0.1)',
          text: t('connection.wsDisconnected'),
          pulse: false,
        }
      default:
        return {
          color: 'var(--text-tertiary)',
          bgColor: 'var(--bg-secondary)',
          text: t('status.offline'),
          pulse: false,
        }
    }
  }

  const formatLastUpdate = () => {
    if (lastUpdateTs == null) return t('common.noData')
    const seconds = Math.floor((now - lastUpdateTs) / 1000)
    if (seconds < 60) return t('time.justNow')
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return t('time.minutesAgo', { count: minutes })
    const hours = Math.floor(minutes / 60)
    return t('time.hoursAgo', { count: hours })
  }

  const status = getStatusConfig()

  return (
    <div className="bg-[var(--surface)]/80 backdrop-blur-sm border-b border-[var(--border-light)] relative overflow-hidden">
      {/* Subtle gradient accent */}
      <div 
        className="absolute top-0 left-0 w-full h-0.5 opacity-60"
        style={{ 
          background: `linear-gradient(90deg, transparent 0%, ${status.color} 50%, transparent 100%)`
        }}
      />
      
      <div className="container-responsive relative">
        <div className="flex items-center justify-between gap-2 py-2 md:py-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="relative flex items-center justify-center shrink-0">
                {/* Outer glow ring */}
                {status.pulse && (
                  <div 
                    className="absolute w-6 h-6 rounded-full animate-ping opacity-20"
                    style={{ backgroundColor: status.color }}
                  />
                )}
                {/* Middle ring */}
                <div 
                  className="absolute w-4 h-4 rounded-full opacity-30"
                  style={{ backgroundColor: status.color }}
                />
                {/* Core dot */}
                <div 
                  className="relative w-2 h-2 rounded-full shadow-sm"
                  style={{ 
                    backgroundColor: status.color,
                    boxShadow: `0 0 8px ${status.color}40`
                  }}
                />
              </div>
              <span 
                className="text-xs md:text-sm font-medium px-3 py-1 rounded-full ring-1 ring-inset transition-all duration-300 truncate"
                style={{ 
                  backgroundColor: status.bgColor, 
                  color: status.color,
                  ringColor: `${status.color}30`
                }}
              >
                {status.text}
              </span>
            </div>
            {connectionState === 'disconnected' && (
              <button
                type="button"
                onClick={reconnect}
                className="shrink-0 px-3 py-1.5 min-h-[32px] md:min-h-[36px] rounded-lg text-xs md:text-sm font-semibold border border-[var(--border-medium)] text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] active:bg-[var(--bg-tertiary)] transition-colors"
              >
                {t('common.retry')}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs md:text-sm text-[var(--text-tertiary)] shrink-0">
            <svg className="w-3.5 h-3.5 opacity-60 hidden sm:block" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="font-mono tabular-nums">
              {t('connection.lastUpdate')}: {formatLastUpdate()}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}