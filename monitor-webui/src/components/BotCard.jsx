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
      className="w-full text-left surface p-5 md:p-6 hover:shadow-[var(--shadow-md)] hover:-translate-y-0.5 transition-all duration-200 group cursor-pointer"
    >
      {/* Header: Status + Exchange */}
      <div className="flex items-start justify-between mb-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider">
              {meta.exchange || 'Unknown'}
            </span>
          </div>
          <h3 className="text-lg font-semibold text-[var(--text-primary)] truncate group-hover:text-[var(--brand-primary)] transition-colors">
            {meta.user || botKey}
          </h3>
        </div>
        
        {/* Status Badge */}
        <span 
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium shrink-0"
          style={{ backgroundColor: status.bgLight, color: status.bg }}
        >
          {status.icon}
          {status.text}
        </span>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 gap-3 mb-4">
        <div className="p-3 rounded-lg bg-[var(--bg-secondary)]">
          <div className="text-xs text-[var(--text-tertiary)] mb-1">{t('bot.equity')}</div>
          <div className="text-base font-semibold font-mono text-[var(--text-primary)]">
            {formatEquity()}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[var(--bg-secondary)]">
          <div className="text-xs text-[var(--text-tertiary)] mb-1">{t('bot.positions')}</div>
          <div className="text-base font-semibold font-mono text-[var(--text-primary)]">
            {positionCount}
          </div>
        </div>
      </div>

      {/* Footer: Uptime + Last Update */}
      <div className="flex items-center justify-between pt-3 border-t border-[var(--border-light)]">
        <div className="flex items-center gap-1.5 text-xs text-[var(--text-tertiary)]">
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span>{formatUptime()}</span>
        </div>
        <div className="text-xs text-[var(--text-tertiary)] font-mono">
          {formatLastUpdate()}
        </div>
      </div>

      {/* Hover Arrow Indicator */}
      <div className="absolute top-5 right-5 opacity-0 group-hover:opacity-100 transition-opacity">
        <svg className="w-5 h-5 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 8l4 4m0 0l-4 4m4-4H3" />
        </svg>
      </div>
    </button>
  )
}
