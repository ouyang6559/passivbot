import React from 'react'
import { useTranslation } from 'react-i18next'
import { useMonitor } from '../context/MonitorContext'

export default function ConnectionStatus() {
  const { t } = useTranslation()
  const { connectionState, lastUpdateTs } = useMonitor()

  const getStatusConfig = () => {
    switch (connectionState) {
      case 'connected':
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
    if (!lastUpdateTs) return t('common.noData')
    const seconds = Math.floor((Date.now() - lastUpdateTs) / 1000)
    if (seconds < 60) return t('time.justNow')
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return t('time.minutesAgo', { count: minutes })
    const hours = Math.floor(minutes / 60)
    return t('time.hoursAgo', { count: hours })
  }

  const status = getStatusConfig()

  return (
    <div className="bg-[var(--surface)] border-b border-[var(--border-light)]">
      <div className="container-responsive">
        <div className="flex items-center justify-between py-2 md:py-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="relative">
                <div 
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: status.color }}
                />
                {status.pulse && (
                  <div 
                    className="absolute inset-0 w-2 h-2 rounded-full animate-ping"
                    style={{ backgroundColor: status.color, opacity: 0.75 }}
                  />
                )}
              </div>
              <span 
                className="text-xs md:text-sm font-medium px-2 py-1 rounded-full"
                style={{ backgroundColor: status.bgColor, color: status.color }}
              >
                {status.text}
              </span>
            </div>
          </div>
          
          <div className="text-xs md:text-sm text-[var(--text-tertiary)] font-mono">
            {t('connection.lastUpdate')}: {formatLastUpdate()}
          </div>
        </div>
      </div>
    </div>
  )
}
