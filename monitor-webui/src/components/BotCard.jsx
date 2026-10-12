import React from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

export default function BotCard({ bot, botKey }) {
  const { t, i18n } = useTranslation()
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
    const equity = account.equity ?? health.equity
    if (equity == null) return '--'
    return `$${equity.toLocaleString(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }

  const formatUptime = () => {
    const uptimeMs = health.uptime_ms
    if (!uptimeMs) return '--'
    const seconds = Math.floor(uptimeMs / 1000)
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor((seconds % 86400) / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    if (days > 0) return t('time.daysHours', { days, hours })
    return t('time.hoursMinutes', { hours, minutes })
  }

  const formatLastUpdate = () => {
    if (!bot.ts) return '--'
    return new Date(bot.ts).toLocaleTimeString(i18n.language)
  }

  const handleClick = () => {
    navigate(`/bot/${encodeURIComponent(botKey)}`)
  }

  return (
    <button
      onClick={handleClick}
      className="relative w-full text-left surface-premium p-5 md:p-6 hover-lift group cursor-pointer overflow-hidden"
    >
      {/* Animated gradient overlay on hover */}
      <div className="absolute inset-0 bg-gradient-to-br from-[var(--brand-primary)]/0 via-[var(--brand-primary)]/0 to-[var(--brand-accent)]/8 opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none" />
      
      {/* Top accent line */}
      <div className="absolute top-0 left-0 right-0 h-0.5 bg-gradient-to-r from-transparent via-[var(--brand-primary)]/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
      
      {/* Content */}
      <div className="relative z-10">
        {/* Header: Status + Exchange */}
        <div className="flex items-start justify-between mb-5">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-widest">
                {meta.exchange || t('common.unknown')}
              </span>
            </div>
            <h3 className="text-lg font-bold text-[var(--text-primary)] truncate group-hover:text-[var(--brand-primary)] transition-colors duration-300">
              {meta.user || botKey}
            </h3>
          </div>
          
          {/* Status Badge with enhanced visual */}
          <span 
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold shrink-0 ring-1 ring-inset transition-all duration-300 group-hover:scale-105"
            style={{ 
              backgroundColor: status.bgLight, 
              color: status.bg,
              ringColor: status.bg + '30'
            }}
          >
            <span className="relative flex h-2 w-2">
              {relayStatus === 'active' && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75" style={{ backgroundColor: status.bg }}></span>
              )}
              <span className="relative inline-flex rounded-full h-2 w-2" style={{ backgroundColor: status.bg }}></span>
            </span>
            {status.text}
          </span>
        </div>

        {/* Metrics Grid with premium styling */}
        <div className="grid grid-cols-2 gap-3 mb-5">
          <div className="metric-card">
            <div className="relative">
              <div className="flex items-center gap-1.5 mb-2">
                <svg className="w-3.5 h-3.5 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <div className="text-xs text-[var(--text-tertiary)] font-semibold uppercase tracking-wide">{t('bot.equity')}</div>
              </div>
              <div className="text-lg font-bold font-mono text-[var(--text-primary)] tracking-tight">
                {formatEquity()}
              </div>
            </div>
          </div>
          <div className="metric-card">
            <div className="relative">
              <div className="flex items-center gap-1.5 mb-2">
                <svg className="w-3.5 h-3.5 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                </svg>
                <div className="text-xs text-[var(--text-tertiary)] font-semibold uppercase tracking-wide">{t('bot.positions')}</div>
              </div>
              <div className="text-lg font-bold font-mono text-[var(--text-primary)] tracking-tight">
                {positionCount}
              </div>
            </div>
          </div>
        </div>

        {/* Footer: Uptime + Last Update with refined styling */}
        <div className="flex items-center justify-between pt-4 border-t border-[var(--border-light)]">
          <div className="flex items-center gap-2 text-xs text-[var(--text-tertiary)]">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="font-semibold">{formatUptime()}</span>
          </div>
          <div className="text-xs text-[var(--text-tertiary)] font-mono tabular-nums font-medium">
            {formatLastUpdate()}
          </div>
        </div>
      </div>

      {/* Enhanced Hover Arrow Indicator */}
      <div className="absolute top-6 right-6 opacity-0 group-hover:opacity-100 transition-all duration-500 transform translate-x-3 group-hover:translate-x-0">
        <div className="w-8 h-8 rounded-full bg-[var(--brand-primary)]/10 flex items-center justify-center group-hover:bg-[var(--brand-primary)]/20 transition-colors duration-300">
          <svg className="w-4 h-4 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M17 8l4 4m0 0l-4 4m4-4H3" />
          </svg>
        </div>
      </div>
    </button>
  )
}
