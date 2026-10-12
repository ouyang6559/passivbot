import React from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useMonitor } from '../context/MonitorContext'

export default function BotDetail() {
  const { t } = useTranslation()
  const { botKey } = useParams()
  const navigate = useNavigate()
  const { bots } = useMonitor()

  const bot = bots.get(decodeURIComponent(botKey))

  if (!bot) {
    return (
      <main className="flex-1 container-responsive py-8 md:py-12">
        <div className="surface-elevated p-12 md:p-16 text-center">
          <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[var(--bg-secondary)] flex items-center justify-center">
            <svg className="w-8 h-8 text-[var(--text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <h3 className="text-xl font-semibold text-[var(--text-primary)] mb-2">
            {t('common.noData')}
          </h3>
          <button
            onClick={() => navigate('/')}
            className="mt-4 px-6 py-3 bg-[var(--brand-primary)] text-white rounded-lg font-medium hover:bg-[var(--brand-secondary)] transition-colors"
          >
            {t('nav.dashboard')}
          </button>
        </div>
      </main>
    )
  }

  const payload = bot.payload || {}
  const meta = payload.meta || {}
  const health = payload.health || {}
  const account = payload.account || {}
  const positions = payload.positions || {}
  const openOrders = payload.open_orders || {}

  const positionList = Object.entries(positions).flatMap(([symbol, sides]) => {
    const result = []
    if (sides.long && sides.long.size > 0) {
      result.push({ symbol, side: 'long', ...sides.long })
    }
    if (sides.short && sides.short.size > 0) {
      result.push({ symbol, side: 'short', ...sides.short })
    }
    return result
  })

  const orderList = Object.entries(openOrders).flatMap(([symbol, orders]) =>
    orders.map(order => ({ symbol, ...order }))
  )

  const formatEquity = () => {
    const equity = account.equity || health.equity || 0
    return `$${equity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }

  const formatBalance = () => {
    const balance = account.balance_raw || 0
    return `$${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }

  const formatUptime = () => {
    const uptimeMs = health.uptime_ms || 0
    const seconds = Math.floor(uptimeMs / 1000)
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor((seconds % 86400) / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    if (days > 0) return `${days}d ${hours}h`
    return `${hours}h ${minutes}m`
  }

  const statusConfig = {
    active: { bg: 'var(--success)', text: t('status.active') },
    stale: { bg: 'var(--warning)', text: t('status.stale') },
    offline: { bg: 'var(--error)', text: t('status.offline') },
  }
  const status = statusConfig[bot.relay?.status] || statusConfig.offline

  return (
    <main className="flex-1 container-responsive py-8 md:py-12">
      {/* Back Button */}
      <button
        onClick={() => navigate('/')}
        className="flex items-center gap-2 mb-6 text-[var(--text-secondary)] hover:text-[var(--brand-primary)] transition-colors group"
      >
        <svg className="w-5 h-5 group-hover:-translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
        </svg>
        <span className="font-medium">{t('nav.dashboard')}</span>
      </button>

      {/* Bot Header */}
      <div className="surface-elevated p-6 md:p-8 mb-6">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 mb-6">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <span className="text-sm font-medium text-[var(--text-tertiary)] uppercase tracking-wider">
                {meta.exchange}
              </span>
              <span 
                className="px-3 py-1 rounded-full text-xs font-medium"
                style={{ backgroundColor: `${status.bg}20`, color: status.bg }}
              >
                {status.text}
              </span>
            </div>
            <h1 className="text-3xl md:text-4xl font-bold text-[var(--text-primary)]">
              {meta.user || botKey}
            </h1>
          </div>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="p-4 rounded-lg bg-[var(--bg-secondary)]">
            <div className="text-xs text-[var(--text-tertiary)] mb-1">{t('bot.equity')}</div>
            <div className="text-xl font-semibold font-mono text-[var(--text-primary)]">
              {formatEquity()}
            </div>
          </div>
          <div className="p-4 rounded-lg bg-[var(--bg-secondary)]">
            <div className="text-xs text-[var(--text-tertiary)] mb-1">{t('bot.balance')}</div>
            <div className="text-xl font-semibold font-mono text-[var(--text-primary)]">
              {formatBalance()}
            </div>
          </div>
          <div className="p-4 rounded-lg bg-[var(--bg-secondary)]">
            <div className="text-xs text-[var(--text-tertiary)] mb-1">{t('bot.uptime')}</div>
            <div className="text-xl font-semibold font-mono text-[var(--text-primary)]">
              {formatUptime()}
            </div>
          </div>
          <div className="p-4 rounded-lg bg-[var(--bg-secondary)]">
            <div className="text-xs text-[var(--text-tertiary)] mb-1">Loop Time</div>
            <div className="text-xl font-semibold font-mono text-[var(--text-primary)]">
              {health.last_loop_duration_ms || 0}ms
            </div>
          </div>
        </div>
      </div>

      {/* Positions Section */}
      <div className="surface-elevated p-6 md:p-8 mb-6">
        <h2 className="text-2xl font-bold text-[var(--text-primary)] mb-6">
          {t('bot.positions')} ({positionList.length})
        </h2>
        {positionList.length === 0 ? (
          <div className="text-center py-12">
            <p className="text-[var(--text-secondary)]">{t('common.noData')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-6 md:-mx-8 px-6 md:px-8">
            <table className="w-full min-w-[600px]">
              <thead>
                <tr className="border-b border-[var(--border-light)]">
                  <th className="text-left text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.symbol')}</th>
                  <th className="text-left text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.side')}</th>
                  <th className="text-right text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.size')}</th>
                  <th className="text-right text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.price')}</th>
                  <th className="text-right text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.unrealizedPnl')}</th>
                  <th className="text-right text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.walletExposure')}</th>
                </tr>
              </thead>
              <tbody>
                {positionList.map((pos, idx) => (
                  <tr key={idx} className="border-b border-[var(--border-light)] last:border-0 hover:bg-[var(--bg-secondary)] transition-colors">
                    <td className="py-4 text-sm font-semibold text-[var(--text-primary)]">{pos.symbol}</td>
                    <td className="py-4">
                      <span className={`px-2 py-1 rounded text-xs font-medium ${
                        pos.side === 'long' 
                          ? 'bg-[rgba(46,106,69,0.1)] text-[var(--success)]' 
                          : 'bg-[rgba(159,47,33,0.1)] text-[var(--error)]'
                      }`}>
                        {pos.side === 'long' ? t('position.long') : t('position.short')}
                      </span>
                    </td>
                    <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)]">{pos.size?.toFixed(6)}</td>
                    <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)]">{pos.price?.toFixed(2)}</td>
                    <td className={`py-4 text-sm font-mono text-right font-semibold ${
                      pos.upnl >= 0 ? 'text-[var(--success)]' : 'text-[var(--error)]'
                    }`}>
                      {pos.upnl?.toFixed(2)}
                    </td>
                    <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)]">{((pos.wallet_exposure || 0) * 100).toFixed(2)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Orders Section */}
      <div className="surface-elevated p-6 md:p-8">
        <h2 className="text-2xl font-bold text-[var(--text-primary)] mb-6">
          {t('bot.orders')} ({orderList.length})
        </h2>
        {orderList.length === 0 ? (
          <div className="text-center py-12">
            <p className="text-[var(--text-secondary)]">{t('common.noData')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-6 md:-mx-8 px-6 md:px-8">
            <table className="w-full min-w-[500px]">
              <thead>
                <tr className="border-b border-[var(--border-light)]">
                  <th className="text-left text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.symbol')}</th>
                  <th className="text-left text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.side')}</th>
                  <th className="text-right text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.size')}</th>
                  <th className="text-right text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.price')}</th>
                </tr>
              </thead>
              <tbody>
                {orderList.slice(0, 20).map((order, idx) => (
                  <tr key={idx} className="border-b border-[var(--border-light)] last:border-0 hover:bg-[var(--bg-secondary)] transition-colors">
                    <td className="py-4 text-sm font-semibold text-[var(--text-primary)]">{order.symbol}</td>
                    <td className="py-4">
                      <span className={`px-2 py-1 rounded text-xs font-medium ${
                        order.side === 'buy' 
                          ? 'bg-[rgba(46,106,69,0.1)] text-[var(--success)]' 
                          : 'bg-[rgba(159,47,33,0.1)] text-[var(--error)]'
                      }`}>
                        {order.side}
                      </span>
                    </td>
                    <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)]">{order.qty?.toFixed(6)}</td>
                    <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)]">{order.price?.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </main>
  )
}
