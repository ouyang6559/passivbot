import React from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

export default function BotCard({ bot, botKey }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  
  const payload = bot.payload || {}
  const meta = payload.meta || {}
  const health = payload.health || {}
  const account = payload.account || {}
  const positions = payload.positions || {}
  
  const positionCount = Object.keys(positions).length
  const relayStatus = bot.relay?.status || 'unknown'
  
  const statusConfig = {
    active: { 
      bg: 'var(--success)', 
      bgLight: 'rgba(46, 106, 69, 0.1)',
      text: t('status.active'),
      icon: (
        <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 8 8">
          <circle cx="4" cy="4" r="4" />
        </svg>
      )
    },
    stale: { 
      bg: 'var(--warning)', 
      bgLight: 'rgba(164, 107, 8, 0.1)',
      text: t('status.stale'),
      icon: (
        <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 8 8">
          <circle cx="4" cy="4" r="4" />
        </svg>
      )
    },
    offline: { 
      bg: 'var(--error)', 
      bgLight: 'rgba(159, 47, 33, 0.1)',
      text: t('status.offline'),
      icon: (
        <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 8 8">
          <circle cx="4" cy="4" r="4" />
        </svg>
      )
    },
  }
  
  const status = statusConfig[relayStatus] || statusConfig.offline

  const formatEquity = () => {
    const equity = account.equity || health.equity
    if (equity == null) return '--'
    return `$${equity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }

  const formatUptime = () => {
    const uptimeMs = health.uptime_ms
    if (!uptimeMs) return '--'
    const seconds = Math.floor(uptimeMs / 1000)
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor((seconds % 86400) / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    if (days > 0) return `${days}d ${hours}h`
    return `${hours}h ${minutes}m`
  }

  const formatLastUpdate = () => {
    if (!bot.ts) return '--'
    return new Date(bot.ts).toLocaleTimeString()
  }

  const handleClick = () => {
    navigate(`/bot/${encodeURIComponent(botKey)}`)
  }

  return (
    <button
      onClick={handleClick}
      className="relative w-full text-left surface p-5 md:p-6 hover:shadow-[var(--shadow-lg)] hover:-translate-y-1 transition-all duration-300 group cursor-pointer overflow-hidden"
    >
      {/* Subtle gradient overlay on hover */}
      <div className="absolute inset-0 bg-gradient-to-br from-[var(--brand-primary)]/0 via-[var(--brand-primary)]/0 to-[var(--brand-primary)]/5 opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none" />
      
      {/* Content */}
      <div className="relative z-10">
        {/* Header: Status + Exchange */}
        <div className="flex items-start justify-between mb-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider">
                {meta.exchange || 'Unknown'}
              </span>
            </div>
            <h3 className="text-lg font-semibold text-[var(--text-primary)] truncate group-hover:text-[var(--brand-primary)] transition-colors duration-200">
              {meta.user || botKey}
            </h3>
          </div>
          
          {/* Status Badge with enhanced visual */}
          <span 
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium shrink-0 ring-1 ring-inset transition-all duration-200"
            style={{ 
              backgroundColor: status.bgLight, 
              color: status.bg,
              ringColor: status.bg + '20'
            }}
          >
            {status.icon}
            {status.text}
          </span>
        </div>

        {/* Metrics Grid with improved visual hierarchy */}
        <div className="grid grid-cols-2 gap-3 mb-4">
          <div className="relative p-3 rounded-lg bg-gradient-to-br from-[var(--bg-secondary)] to-[var(--bg-tertiary)] overflow-hidden group/metric">
            <div className="absolute top-0 right-0 w-12 h-12 bg-gradient-to-br from-[var(--brand-primary)]/5 to-transparent rounded-full -translate-y-6 translate-x-6 group-hover/metric:scale-150 transition-transform duration-500" />
            <div className="relative">
              <div className="text-xs text-[var(--text-tertiary)] mb-1 font-medium">{t('bot.equity')}</div>
              <div className="text-base font-semibold font-mono text-[var(--text-primary)] tracking-tight">
                {formatEquity()}
              </div>
            </div>
          </div>
          <div className="relative p-3 rounded-lg bg-gradient-to-br from-[var(--bg-secondary)] to-[var(--bg-tertiary)] overflow-hidden group/metric">
            <div className="absolute top-0 right-0 w-12 h-12 bg-gradient-to-br from-[var(--brand-primary)]/5 to-transparent rounded-full -translate-y-6 translate-x-6 group-hover/metric:scale-150 transition-transform duration-500" />
            <div className="relative">
              <div className="text-xs text-[var(--text-tertiary)] mb-1 font-medium">{t('bot.positions')}</div>
              <div className="text-base font-semibold font-mono text-[var(--text-primary)] tracking-tight">
                {positionCount}
              </div>
            </div>
          </div>
        </div>

        {/* Footer: Uptime + Last Update with refined styling */}
        <div className="flex items-center justify-between pt-3 border-t border-[var(--border-light)]">
          <div className="flex items-center gap-1.5 text-xs text-[var(--text-tertiary)]">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="font-medium">{formatUptime()}</span>
          </div>
          <div className="text-xs text-[var(--text-tertiary)] font-mono tabular-nums">
            {formatLastUpdate()}
          </div>
        </div>
      </div>

      {/* Enhanced Hover Arrow Indicator */}
      <div className="absolute top-5 right-5 opacity-0 group-hover:opacity-100 transition-all duration-300 transform translate-x-2 group-hover:translate-x-0">
        <svg className="w-5 h-5 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 8l4 4m0 0l-4 4m4-4H3" />
        </svg>
      </div>
    </button>
  )
}
