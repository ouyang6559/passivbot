import React from 'react'
import { useTranslation } from 'react-i18next'
import { useNow } from '../hooks/useNow'

export default function PriceTicksPanel({ market, focusSymbol }) {
  const { t } = useTranslation()
  const now = useNow()

  // Get all symbols with price data
  const symbols = Object.entries(market || {})
    .filter(([, data]) => data.last_price !== undefined)
    .map(([symbol, data]) => ({
      symbol,
      price: data.last_price,
      timestamp: data.last_price_ts_ms,
      age: now && data.last_price_ts_ms ? now - data.last_price_ts_ms : null
    }))
    .sort((a, b) => {
      // Show focused symbol first if set
      if (focusSymbol) {
        if (a.symbol === focusSymbol) return -1
        if (b.symbol === focusSymbol) return 1
      }
      // Then sort by most recent
      return (b.timestamp || 0) - (a.timestamp || 0)
    })

  const formatPrice = (price) => {
    if (price === undefined || price === null) return '-'
    return price < 1 ? price.toFixed(6) : price.toFixed(2)
  }

  const formatAge = (age) => {
    if (age === null) return '-'
    if (age < 1000) return `${age}ms`
    if (age < 60000) return `${(age / 1000).toFixed(1)}s`
    if (age < 3600000) return `${(age / 60000).toFixed(1)}m`
    return `${(age / 3600000).toFixed(1)}h`
  }

  const getAgeColor = (age) => {
    if (age === null) return 'text-[var(--text-tertiary)]'
    if (age < 5000) return 'text-[var(--success)]'
    if (age < 30000) return 'text-[var(--warning)]'
    return 'text-[var(--error)]'
  }

  if (symbols.length === 0) {
    return (
      <div className="surface-elevated p-6 md:p-8 animate-fade-in">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold text-[var(--text-primary)]">
            {t('ticks.title', 'Price Ticks')}
          </h2>
        </div>
        <div className="text-center py-8">
          <p className="text-[var(--text-secondary)] text-sm">
            {t('ticks.noTicks', 'No price ticks yet')}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="surface-elevated p-6 md:p-8 mb-6 animate-fade-in">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold text-[var(--text-primary)]">
          {t('ticks.title', 'Price Ticks')}
        </h2>
        <span className="px-3 py-1 rounded-full text-sm font-medium bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
          {symbols.length}
        </span>
      </div>

      <div className="overflow-x-auto -mx-6 md:-mx-8 px-6 md:px-8">
        <table className="w-full min-w-[500px]">
          <thead>
            <tr className="border-b-2 border-[var(--border-light)]">
              <th className="text-left text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                {t('position.symbol', 'Symbol')}
              </th>
              <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                {t('ticks.price', 'Price')}
              </th>
              <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                {t('ticks.age', 'Age')}
              </th>
            </tr>
          </thead>
          <tbody>
            {symbols.map((tick) => (
              <tr
                key={tick.symbol}
                className={`border-b border-[var(--border-light)] last:border-0 transition-colors ${
                  focusSymbol === tick.symbol
                    ? 'bg-[var(--brand-primary)]/5'
                    : 'hover:bg-[var(--bg-secondary)]/50'
                }`}
              >
                <td className="py-4 text-sm font-bold text-[var(--text-primary)]">
                  {tick.symbol}
                </td>
                <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)] tabular-nums">
                  {formatPrice(tick.price)}
                </td>
                <td className={`py-4 text-sm font-mono text-right tabular-nums ${getAgeColor(tick.age)}`}>
                  {formatAge(tick.age)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
