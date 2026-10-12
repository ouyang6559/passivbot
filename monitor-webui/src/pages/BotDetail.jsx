import React, { useState } from 'react'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useMonitor } from '../context/monitorState'
import PnLPanel from '../components/PnLPanel'
import MarketOverview from '../components/MarketOverview'
import FocusSymbolSelector from '../components/FocusSymbolSelector'
import FocusPanel from '../components/FocusPanel'
import PriceTicksPanel from '../components/PriceTicksPanel'
import { dashboardReturnTarget } from './dashboardNavigation'
import { botDetailPath } from './botDetailNavigation'

export default function BotDetail() {
  const { t, i18n } = useTranslation()
  const { botKey } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { bots } = useMonitor()
  // Hooks 必须位于任何提前 return 之前，避免 bot 数据晚到时 hooks 数量不一致
  const [focusSymbol, setFocusSymbol] = useState(null)

  const bot = bots.get(decodeURIComponent(botKey))

  if (!bot) {
    return (
      <main className="flex-1 container-responsive py-8 md:py-12">
        <div className="surface-elevated p-12 md:p-16 text-center animate-scale-in">
          <div className="relative w-20 h-20 mx-auto mb-6">
            <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[var(--brand-primary)] to-[var(--brand-accent)] opacity-10 animate-pulse"></div>
            <div className="relative w-full h-full rounded-full bg-[var(--bg-secondary)] flex items-center justify-center">
              <svg className="w-10 h-10 text-[var(--text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
          </div>
          <h3 className="text-2xl font-semibold text-[var(--text-primary)] mb-3">
            {t('common.noData')}
          </h3>
          <p className="text-[var(--text-secondary)] mb-6">
            {t('bot.detailUnavailable')}
          </p>
          <button
            onClick={() => navigate('/')}
            className="px-6 py-3 bg-[var(--brand-primary)] text-white rounded-lg font-medium hover:bg-[var(--brand-secondary)] transition-colors shadow-[var(--shadow-md)] hover:shadow-[var(--shadow-lg)]"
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
  const market = payload.market || {}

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
    const equity = account.equity ?? health.equity
    if (equity == null) return '--'
    return `$${equity.toLocaleString(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }

  const formatBalance = () => {
    const balance = account.balance_raw
    if (balance == null) return '--'
    return `$${balance.toLocaleString(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }

  const formatUptime = () => {
    const uptimeMs = health.uptime_ms
    if (uptimeMs == null) return '--'
    const seconds = Math.floor(uptimeMs / 1000)
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor((seconds % 86400) / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    if (days > 0) return t('time.daysHours', { days, hours })
    return t('time.hoursMinutes', { hours, minutes })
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
        onClick={() => navigate(dashboardReturnTarget(location.state))}
        className="flex items-center gap-2 mb-6 text-[var(--text-secondary)] hover:text-[var(--brand-primary)] transition-colors group"
      >
        <svg className="w-5 h-5 group-hover:-translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
        </svg>
        <span className="font-medium">{t('nav.dashboard')}</span>
      </button>

      {/* Bot Header */}
      <div className="surface-premium p-6 md:p-8 mb-6 animate-slide-up">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 mb-6">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <span className="text-sm font-semibold text-[var(--text-tertiary)] uppercase tracking-widest">
                {meta.exchange}
              </span>
              <span
                className="px-3 py-1 rounded-full text-xs font-semibold ring-1 ring-inset transition-all duration-300"
                style={{ backgroundColor: `${status.bg}15`, color: status.bg, ringColor: `${status.bg}30` }}
              >
                {status.text}
              </span>
            </div>
            <h1 className="text-3xl md:text-4xl font-bold text-[var(--text-primary)]">
              {meta.user || botKey}
            </h1>
          </div>
          {bots.size > 1 && (
            <label className="block w-full md:w-72">
              <span className="block text-xs font-semibold text-[var(--text-tertiary)] mb-1.5">
                {t('bot.switchInstance')}
              </span>
              <select
                aria-label={t('bot.switchInstance')}
                value={botKey}
                onChange={(event) => navigate(botDetailPath(event.target.value), { replace: true })}
                className="w-full min-h-[44px] px-3 rounded-lg border border-[var(--border-light)] bg-[var(--surface)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              >
                {[...bots.entries()].map(([key, item]) => {
                  const itemMeta = item.payload?.meta || {}
                  return (
                    <option key={key} value={key}>
                      {itemMeta.exchange || t('common.unknown')} / {itemMeta.user || key}
                    </option>
                  )
                })}
              </select>
            </label>
          )}
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="metric-card">
            <div className="flex items-center gap-2 mb-2">
              <svg className="w-4 h-4 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <div className="text-xs text-[var(--text-tertiary)] font-semibold uppercase tracking-wide">{t('bot.equity')}</div>
            </div>
            <div className="text-xl font-bold font-mono text-[var(--text-primary)]">
              {formatEquity()}
            </div>
          </div>
          <div className="metric-card">
            <div className="flex items-center gap-2 mb-2">
              <svg className="w-4 h-4 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
              </svg>
              <div className="text-xs text-[var(--text-tertiary)] font-semibold uppercase tracking-wide">{t('bot.balance')}</div>
            </div>
            <div className="text-xl font-bold font-mono text-[var(--text-primary)]">
              {formatBalance()}
            </div>
          </div>
          <div className="metric-card">
            <div className="flex items-center gap-2 mb-2">
              <svg className="w-4 h-4 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <div className="text-xs text-[var(--text-tertiary)] font-semibold uppercase tracking-wide">{t('bot.uptime')}</div>
            </div>
            <div className="text-xl font-bold font-mono text-[var(--text-primary)]">
              {formatUptime()}
            </div>
          </div>
          <div className="metric-card">
            <div className="flex items-center gap-2 mb-2">
              <svg className="w-4 h-4 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
              <div className="text-xs text-[var(--text-tertiary)] font-semibold uppercase tracking-wide">{t('bot.loopTime')}</div>
            </div>
            <div className="text-xl font-bold font-mono text-[var(--text-primary)]">
              {health.last_loop_duration_ms == null ? '--' : `${health.last_loop_duration_ms}ms`}
            </div>
          </div>
        </div>
      </div>

      {/* Positions Section */}
      <div className="surface-elevated p-6 md:p-8 mb-6 animate-fade-in" style={{ animationDelay: '100ms' }}>
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold text-[var(--text-primary)]">
            {t('bot.positions')}
          </h2>
          <span className="px-3 py-1 rounded-full text-sm font-medium bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
            {positionList.length}
          </span>
        </div>
        {positionList.length === 0 ? (
          <div className="text-center py-16">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[var(--bg-secondary)] flex items-center justify-center">
              <svg className="w-8 h-8 text-[var(--text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
              </svg>
            </div>
            <p className="text-[var(--text-secondary)] text-sm">{t('bot.noOpenPositions')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-6 md:-mx-8 px-6 md:px-8">
            <table className="w-full min-w-[600px]">
              <thead>
                <tr className="border-b-2 border-[var(--border-light)]">
                  <th className="text-left text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.symbol')}</th>
                  <th className="text-left text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.side')}</th>
                  <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.size')}</th>
                  <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.price')}</th>
                  <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.unrealizedPnl')}</th>
                  <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.walletExposure')}</th>
                </tr>
              </thead>
              <tbody>
                {positionList.map((pos, idx) => (
                  <tr key={idx} className="border-b border-[var(--border-light)] last:border-0 hover:bg-[var(--bg-secondary)]/50 transition-colors group">
                    <td className="py-4 text-sm font-bold text-[var(--text-primary)] group-hover:text-[var(--brand-primary)] transition-colors">{pos.symbol}</td>
                    <td className="py-4">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${
                        pos.side === 'long' 
                          ? 'bg-[rgba(46,106,69,0.1)] text-[var(--success)] ring-1 ring-inset ring-[var(--success)]/20' 
                          : 'bg-[rgba(159,47,33,0.1)] text-[var(--error)] ring-1 ring-inset ring-[var(--error)]/20'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${pos.side === 'long' ? 'bg-[var(--success)]' : 'bg-[var(--error)]'}`}></span>
                        {pos.side === 'long' ? t('position.long') : t('position.short')}
                      </span>
                    </td>
                    <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)] tabular-nums">{pos.size?.toFixed(6)}</td>
                    <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)] tabular-nums">{pos.price?.toFixed(2)}</td>
                    <td className={`py-4 text-sm font-mono text-right font-bold tabular-nums ${
                      pos.upnl >= 0 ? 'text-[var(--success)]' : 'text-[var(--error)]'
                    }`}>
                      <span className="inline-flex items-center gap-1">
                        {pos.upnl >= 0 ? (
                          <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                            <path fillRule="evenodd" d="M5.293 9.707a1 1 0 010-1.414l4-4a1 1 0 011.414 0l4 4a1 1 0 01-1.414 1.414L11 7.414V15a1 1 0 11-2 0V7.414L6.707 9.707a1 1 0 01-1.414 0z" clipRule="evenodd" />
                          </svg>
                        ) : (
                          <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                            <path fillRule="evenodd" d="M14.707 10.293a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 111.414-1.414L9 12.586V5a1 1 0 012 0v7.586l2.293-2.293a1 1 0 011.414 0z" clipRule="evenodd" />
                          </svg>
                        )}
                        {pos.upnl?.toFixed(2)}
                      </span>
                    </td>
                    <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)] tabular-nums">{((pos.wallet_exposure || 0) * 100).toFixed(2)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Orders Section */}
      <div className="surface-elevated p-6 md:p-8 mb-6 animate-fade-in" style={{ animationDelay: '200ms' }}>
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold text-[var(--text-primary)]">
            {t('bot.orders')}
          </h2>
          <span className="px-3 py-1 rounded-full text-sm font-medium bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
            {orderList.length}
          </span>
        </div>
        {orderList.length === 0 ? (
          <div className="text-center py-16">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[var(--bg-secondary)] flex items-center justify-center">
              <svg className="w-8 h-8 text-[var(--text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 5" />
              </svg>
            </div>
            <p className="text-[var(--text-secondary)] text-sm">{t('bot.noActiveOrders')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-6 md:-mx-8 px-6 md:px-8">
            <table className="w-full min-w-[500px]">
              <thead>
                <tr className="border-b-2 border-[var(--border-light)]">
                  <th className="text-left text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.symbol')}</th>
                  <th className="text-left text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.side')}</th>
                  <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.size')}</th>
                  <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">{t('position.price')}</th>
                </tr>
              </thead>
              <tbody>
                {orderList.slice(0, 20).map((order, idx) => (
                  <tr key={idx} className="border-b border-[var(--border-light)] last:border-0 hover:bg-[var(--bg-secondary)]/50 transition-colors group">
                    <td className="py-4 text-sm font-bold text-[var(--text-primary)] group-hover:text-[var(--brand-primary)] transition-colors">{order.symbol}</td>
                    <td className="py-4">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${
                        order.side === 'buy' 
                          ? 'bg-[rgba(46,106,69,0.1)] text-[var(--success)] ring-1 ring-inset ring-[var(--success)]/20' 
                          : 'bg-[rgba(159,47,33,0.1)] text-[var(--error)] ring-1 ring-inset ring-[var(--error)]/20'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${order.side === 'buy' ? 'bg-[var(--success)]' : 'bg-[var(--error)]'}`}></span>
                        {order.side === 'buy' ? t('order.buy') : order.side === 'sell' ? t('order.sell') : order.side}
                      </span>
                    </td>
                    <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)] tabular-nums">{order.qty?.toFixed(6)}</td>
                    <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)] tabular-nums">{order.price?.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* PnL Statistics */}
      <div className="mb-6 animate-fade-in" style={{ animationDelay: '250ms' }}>
        <PnLPanel exchange={meta.exchange} user={meta.user} />
      </div>

      {/* Focus Symbol Selector */}
      <FocusSymbolSelector
        market={market}
        positions={positions}
        focusSymbol={focusSymbol}
        onFocusChange={setFocusSymbol}
      />

      {/* Focus Panel */}
      <FocusPanel
        market={market}
        positions={positions}
        focusSymbol={focusSymbol}
      />

      {/* Market Overview */}
      <MarketOverview
        market={market}
        positions={positions}
        focusSymbol={focusSymbol}
        onFocusChange={setFocusSymbol}
      />

      {/* Price Ticks */}
      <PriceTicksPanel market={market} focusSymbol={focusSymbol} />

      {/* Strategy Panels */}
      <StrategyPanels payload={payload} focusSymbol={focusSymbol} />

      {/* Recent Events Section */}
      <RecentEventsPanel events={bot.recentEvents || []} />
    </main>
  )
}

function StrategyPanels({ payload, focusSymbol }) {
  const trailing = payload.trailing || {}
  const forager = payload.forager || {}
  const unstuck = payload.unstuck || {}

  const hasTrailing = Object.keys(trailing).length > 0
  const hasForager = Object.keys(forager).length > 0
  const hasUnstuck = Object.keys(unstuck).length > 0

  if (!hasTrailing && !hasForager && !hasUnstuck) {
    return null
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6 animate-fade-in" style={{ animationDelay: '300ms' }}>
      {hasTrailing && <TrailingPanel trailing={trailing} focusSymbol={focusSymbol} />}
      {hasForager && <ForagerPanel forager={forager} />}
      {hasUnstuck && <UnstuckPanel unstuck={unstuck} focusSymbol={focusSymbol} />}
    </div>
  )
}

function TrailingPanel({ trailing, focusSymbol }) {
  const { t } = useTranslation()

  const trailingItems = []
  for (const [symbol, sides] of Object.entries(trailing)) {
    // Filter by focus symbol if set
    if (focusSymbol && symbol !== focusSymbol) continue

    for (const [pside, kinds] of Object.entries(sides || {})) {
      for (const [kind, data] of Object.entries(kinds || {})) {
        if (data && typeof data === 'object') {
          trailingItems.push({ symbol, pside, kind, ...data })
        }
      }
    }
  }

  return (
    <div className="surface-elevated p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-xl font-bold text-[var(--text-primary)]">
          {t('bot.trailing')}
        </h3>
        <span className="px-2 py-1 rounded-full text-xs font-medium bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
          {trailingItems.length}
        </span>
      </div>
      {trailingItems.length === 0 ? (
        <div className="text-center py-8">
          <p className="text-[var(--text-secondary)] text-sm">{t('bot.noTrailingOrders')}</p>
        </div>
      ) : (
        <div className="space-y-3 max-h-80 overflow-y-auto">
          {trailingItems.slice(0, 10).map((item, idx) => (
            <div key={idx} className="p-3 rounded-lg bg-[var(--bg-secondary)]/30 hover:bg-[var(--bg-secondary)]/50 transition-colors">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-[var(--text-primary)]">{item.symbol}</span>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${
                    item.pside === 'long'
                      ? 'bg-[rgba(46,106,69,0.1)] text-[var(--success)]'
                      : 'bg-[rgba(159,47,33,0.1)] text-[var(--error)]'
                  }`}>
                    {item.pside === 'long' ? t('position.long') : t('position.short')}
                  </span>
                </div>
                <span className="text-xs text-[var(--text-tertiary)]">{item.kind}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-[var(--text-tertiary)]">{t('common.status')}: </span>
                  <span className={`font-medium ${
                    item.status === 'met' ? 'text-[var(--success)]' : 'text-[var(--warning)]'
                  }`}>
                    {item.status ? t(`status.${item.status}`, item.status) : t('status.waiting')}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[var(--text-tertiary)]">{t('position.price')}: </span>
                  <span className="font-mono text-[var(--text-primary)]">
                    {item.current_price?.toFixed(2) || '--'}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ForagerPanel({ forager }) {
  const { t } = useTranslation()

  return (
    <div className="surface-elevated p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-xl font-bold text-[var(--text-primary)]">
          {t('bot.forager')}
        </h3>
      </div>
      <div className="space-y-4">
        {['long', 'short'].map(pside => {
          const data = forager[pside]
          if (!data) return null

          const slots = data.slots || {}
          const enabled = data.enabled || false

          return (
            <div key={pside} className="p-3 rounded-lg bg-[var(--bg-secondary)]/30">
              <div className="flex items-center justify-between mb-2">
                <span className={`text-sm font-bold ${
                  pside === 'long' ? 'text-[var(--success)]' : 'text-[var(--error)]'
                }`}>
                  {pside === 'long' ? t('position.long') : t('position.short')}
                </span>
                <span className={`text-xs px-2 py-0.5 rounded-full ${
                  enabled
                    ? 'bg-[rgba(46,106,69,0.1)] text-[var(--success)]'
                    : 'bg-[var(--bg-secondary)] text-[var(--text-tertiary)]'
                }`}>
                  {enabled ? t('bot.enabled') : t('bot.disabled')}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs mb-2">
                <div>
                  <div className="text-[var(--text-tertiary)]">{t('bot.slots')}</div>
                  <div className="font-mono font-medium text-[var(--text-primary)]">
                    {slots.current ?? '--'}/{slots.max ?? '--'}
                  </div>
                </div>
                <div>
                  <div className="text-[var(--text-tertiary)]">{t('bot.open')}</div>
                  <div className="font-mono font-medium text-[var(--text-primary)]">
                    {slots.open ?? '--'}
                  </div>
                </div>
                <div>
                  <div className="text-[var(--text-tertiary)]">{t('bot.next')}</div>
                  <div className="font-mono font-medium text-[var(--text-primary)] truncate">
                    {data.next_symbol || '--'}
                  </div>
                </div>
              </div>
              {data.ranking && (
                <div className="pt-2 border-t border-[var(--border-light)]">
                  <div className="text-xs text-[var(--text-tertiary)] mb-1">{t('bot.topRankings')}</div>
                  <div className="flex flex-wrap gap-1">
                    {data.ranking.top_total && (
                      <span className="text-xs px-2 py-0.5 rounded bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                        {data.ranking.top_total.symbol}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function UnstuckPanel({ unstuck, focusSymbol }) {
  const { t } = useTranslation()
  const sides = unstuck.sides || {}

  // Filter by focus symbol if set
  const filterBySymbol = (data) => {
    if (!focusSymbol || !data) return data
    if (data.next_symbol === focusSymbol) return data
    return null
  }

  return (
    <div className="surface-elevated p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-xl font-bold text-[var(--text-primary)]">
          {t('bot.unstuck')}
        </h3>
        {unstuck.has_open_order && (
          <span className="text-xs px-2 py-1 rounded-full bg-[rgba(164,107,8,0.1)] text-[var(--warning)]">
            {t('bot.orderOpen')}
          </span>
        )}
      </div>
      <div className="space-y-3">
        {['long', 'short'].map(pside => {
          const data = filterBySymbol(sides[pside])
          if (!data) return null

          const status = data.status || 'unknown'
          const statusColor = status === 'ok' ? 'var(--success)' :
                             status === 'disabled' ? 'var(--text-tertiary)' :
                             'var(--warning)'

          return (
            <div key={pside} className="p-3 rounded-lg bg-[var(--bg-secondary)]/30">
              <div className="flex items-center justify-between mb-2">
                <span className={`text-sm font-bold ${
                  pside === 'long' ? 'text-[var(--success)]' : 'text-[var(--error)]'
                }`}>
                  {pside === 'long' ? t('position.long') : t('position.short')}
                </span>
                <span className="text-xs px-2 py-0.5 rounded-full" style={{
                  backgroundColor: `${statusColor}15`,
                  color: statusColor
                }}>
                  {data.status ? t(`status.${data.status}`, { defaultValue: data.status }) : t('common.unknown')}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs mb-2">
                <div>
                  <div className="text-[var(--text-tertiary)]">{t('bot.allowance')}</div>
                  <div className="font-mono font-medium text-[var(--text-primary)]">
                    {data.allowance_live == null ? '--' : data.allowance_live.toFixed(4)}
                  </div>
                </div>
                <div>
                  <div className="text-[var(--text-tertiary)]">{t('bot.nextSymbol')}</div>
                  <div className="font-mono font-medium text-[var(--text-primary)] truncate">
                    {data.next_symbol || '--'}
                  </div>
                </div>
              </div>
              {data.next_target_price && (
                <div className="pt-2 border-t border-[var(--border-light)] text-xs">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-tertiary)]">{t('bot.targetPrice')}</span>
                    <span className="font-mono text-[var(--text-primary)]">
                      {data.next_target_price.toFixed(2)}
                    </span>
                  </div>
                  {data.next_target_distance_ratio && (
                    <div className="flex justify-between mt-1">
                      <span className="text-[var(--text-tertiary)]">{t('bot.distance')}</span>
                      <span className="font-mono text-[var(--text-primary)]">
                        {(data.next_target_distance_ratio * 100).toFixed(2)}%
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function RecentEventsPanel({ events }) {
  const { t, i18n } = useTranslation()
  
  const formatEventTime = (ts) => {
    if (!ts) return '--'
    const date = new Date(ts)
    return date.toLocaleTimeString(i18n.language)
  }

  const getEventIcon = (kind) => {
    if (kind?.includes('order')) {
      return (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 5" />
        </svg>
      )
    }
    if (kind?.includes('position')) {
      return (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
        </svg>
      )
    }
    if (kind?.includes('fill')) {
      return (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      )
    }
    return (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    )
  }

  const getEventColor = (kind) => {
    if (kind?.includes('order')) return 'var(--brand-primary)'
    if (kind?.includes('position')) return 'var(--success)'
    if (kind?.includes('fill')) return 'var(--warning)'
    return 'var(--text-tertiary)'
  }

  return (
    <div className="surface-elevated p-6 md:p-8 animate-fade-in" style={{ animationDelay: '300ms' }}>
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold text-[var(--text-primary)]">
          {t('bot.recentEvents')}
        </h2>
        <span className="px-3 py-1 rounded-full text-sm font-medium bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
          {events.length}
        </span>
      </div>
      {events.length === 0 ? (
        <div className="text-center py-16">
          <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[var(--bg-secondary)] flex items-center justify-center">
            <svg className="w-8 h-8 text-[var(--text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <p className="text-[var(--text-secondary)] text-sm">{t('bot.noRecentEvents')}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {events.slice(0, 20).map((event, idx) => (
            <div 
              key={idx} 
              className="flex items-start gap-3 p-3 rounded-lg hover:bg-[var(--bg-secondary)]/50 transition-colors group"
            >
              <div 
                className="flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center"
                style={{ 
                  backgroundColor: `${getEventColor(event.kind)}15`,
                  color: getEventColor(event.kind)
                }}
              >
                {getEventIcon(event.kind)}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    {event.kind || t('common.unknown')}
                  </span>
                  {event.symbol && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--bg-secondary)] text-[var(--text-secondary)] font-medium">
                      {event.symbol}
                    </span>
                  )}
                </div>
                {event.payload && (
                  <div className="text-xs text-[var(--text-tertiary)] font-mono truncate">
                    {JSON.stringify(event.payload).slice(0, 100)}
                  </div>
                )}
              </div>
              <div className="flex-shrink-0 text-xs text-[var(--text-tertiary)] font-mono tabular-nums">
                {formatEventTime(event.ts)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
