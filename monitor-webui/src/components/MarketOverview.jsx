import React from 'react'
import { useTranslation } from 'react-i18next'
import { useNow } from '../hooks/useNow'

export default function MarketOverview({ market, positions, focusSymbol, onFocusChange }) {
  const { t } = useTranslation()
  const now = useNow()

  if (!market || Object.keys(market).length === 0) {
    return null
  }

  const symbols = Object.entries(market).map(([symbol, data]) => ({
    symbol,
    ...data,
    position: positions?.[symbol] || null
  }))

  // Sort: symbols with positions first, then by last price timestamp (most recent first)
  symbols.sort((a, b) => {
    const aHasPos = a.position ? 1 : 0
    const bHasPos = b.position ? 1 : 0
    if (aHasPos !== bHasPos) return bHasPos - aHasPos
    
    const aTs = a.last_price_ts_ms || 0
    const bTs = b.last_price_ts_ms || 0
    return bTs - aTs
  })

  const formatPrice = (price) => {
    if (price == null) return '--'
    return price < 1 ? price.toFixed(6) : price.toFixed(2)
  }

  const formatAge = (ts) => {
    if (!ts || !now) return '--'
    const age = now - ts
    if (age < 60000) return `${Math.floor(age / 1000)}s`
    if (age < 3600000) return `${Math.floor(age / 60000)}m`
    return `${Math.floor(age / 3600000)}h`
  }

  return (
    <div className="surface-elevated p-6 md:p-8 mb-6 animate-fade-in">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold text-[var(--text-primary)]">
          {t('bot.market')}
        </h2>
        <span className="px-3 py-1 rounded-full text-sm font-medium bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
          {t('bot.symbolCount', { count: symbols.length })}
        </span>
      </div>

      <div className="overflow-x-auto -mx-6 md:-mx-8 px-6 md:px-8">
        <table className="w-full min-w-[800px]">
          <thead>
            <tr className="border-b-2 border-[var(--border-light)]">
              <th className="text-left text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                {t('position.symbol')}
              </th>
              <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                {t('market.price')}
              </th>
              <th className="text-center text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                {t('market.age')}
              </th>
              <th className="text-center text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                {t('market.tradable')}
              </th>
              <th className="text-center text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                {t('position.long')} / {t('position.short')}
              </th>
              <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                {t('market.emaBands')}
              </th>
              <th className="text-center text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                {t('market.position')}
              </th>
            </tr>
          </thead>
          <tbody>
            {symbols.map((sym) => {
              const isFocus = focusSymbol === sym.symbol
              const longPos = sym.position?.long
              const shortPos = sym.position?.short
              const hasPosition = longPos || shortPos

              return (
                <tr
                  key={sym.symbol}
                  onClick={() => onFocusChange?.(sym.symbol)}
                  className={`border-b border-[var(--border-light)] last:border-0 transition-colors ${
                    onFocusChange ? 'cursor-pointer hover:bg-[var(--bg-secondary)]/50' : ''
                  } ${isFocus ? 'bg-[var(--brand-primary)]/5' : ''}`}
                >
                  <td className="py-4">
                    <div className="flex items-center gap-2">
                      <span className={`text-sm font-bold ${isFocus ? 'text-[var(--brand-primary)]' : 'text-[var(--text-primary)]'}`}>
                        {sym.symbol}
                      </span>
                      {hasPosition && (
                        <span className="w-2 h-2 rounded-full bg-[var(--success)]" title={t('bot.hasPosition')}></span>
                      )}
                    </div>
                  </td>
                  <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)]">
                    {formatPrice(sym.last_price)}
                  </td>
                  <td className="py-4 text-sm text-center text-[var(--text-tertiary)]">
                    {formatAge(sym.last_price_ts_ms)}
                  </td>
                  <td className="py-4 text-center">
                    {sym.tradable ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-[rgba(46,106,69,0.1)] text-[var(--success)]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)]"></span>
                        {t('common.yes')}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-[rgba(159,47,33,0.1)] text-[var(--error)]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--error)]"></span>
                        {t('common.no')}
                      </span>
                    )}
                  </td>
                  <td className="py-4 text-center">
                    <div className="flex items-center justify-center gap-2 text-xs">
                      <span className={`font-medium ${sym.approved?.long ? 'text-[var(--success)]' : 'text-[var(--text-tertiary)]'}`}>
                        {sym.approved?.long ? '✓' : '✗'}
                      </span>
                      <span className="text-[var(--text-tertiary)]">/</span>
                      <span className={`font-medium ${sym.approved?.short ? 'text-[var(--success)]' : 'text-[var(--text-tertiary)]'}`}>
                        {sym.approved?.short ? '✓' : '✗'}
                      </span>
                    </div>
                  </td>
                  <td className="py-4 text-xs font-mono text-right text-[var(--text-secondary)]">
                    {sym.ema_bands?.long?.lower && sym.ema_bands?.long?.upper ? (
                      <div className="flex flex-col gap-0.5">
                        <span>{t('position.long')}: {formatPrice(sym.ema_bands.long.lower)} - {formatPrice(sym.ema_bands.long.upper)}</span>
                        {sym.ema_bands.short?.lower && sym.ema_bands.short?.upper && (
                          <span>{t('position.short')}: {formatPrice(sym.ema_bands.short.lower)} - {formatPrice(sym.ema_bands.short.upper)}</span>
                        )}
                      </div>
                    ) : (
                      <span className="text-[var(--text-tertiary)]">--</span>
                    )}
                  </td>
                  <td className="py-4 text-center">
                    {hasPosition ? (
                      <div className="flex flex-col gap-1">
                        {longPos && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-[rgba(46,106,69,0.1)] text-[var(--success)]">
                            {t('position.long')}: {longPos.size == null ? '--' : longPos.size.toFixed(4)}
                          </span>
                        )}
                        {shortPos && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-[rgba(159,47,33,0.1)] text-[var(--error)]">
                            {t('position.short')}: {shortPos.size == null ? '--' : shortPos.size.toFixed(4)}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-[var(--text-tertiary)]">--</span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
