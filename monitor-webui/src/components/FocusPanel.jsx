import React from 'react'
import { useTranslation } from 'react-i18next'
import { useNow } from '../hooks/useNow'

export default function FocusPanel({ market, positions, focusSymbol }) {
  const { t } = useTranslation()
  const now = useNow()

  if (!focusSymbol || !market?.[focusSymbol]) {
    return null
  }

  const marketData = market[focusSymbol] || {}
  const positionData = positions?.[focusSymbol] || {}
  const longPos = positionData.long || {}
  const shortPos = positionData.short || {}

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

  const formatSize = (size) => {
    if (size == null) return '--'
    return size.toFixed(6)
  }

  const formatPercent = (value) => {
    if (value == null) return '--'
    return `${(value * 100).toFixed(2)}%`
  }

  const formatNumber = (value) => (value == null ? '--' : value.toFixed(2))

  return (
    <div className="surface-elevated p-4 md:p-6 mb-6 animate-fade-in">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-bold text-[var(--text-primary)]">
          {t('focus.panel')} - {focusSymbol}
        </h3>
      </div>

      <div className="space-y-3">
        {/* Last Price */}
        <div className="flex items-center justify-between p-3 rounded-lg bg-[var(--bg-secondary)]/30">
          <span className="text-sm font-medium text-[var(--text-secondary)]">
            {t('focus.lastPrice')}
          </span>
          <div className="flex items-center gap-2">
            <span className="text-sm font-mono font-bold text-[var(--text-primary)]">
              {formatPrice(marketData.last_price)}
            </span>
            <span className="text-xs text-[var(--text-tertiary)]">
              ({formatAge(marketData.last_price_ts_ms)})
            </span>
          </div>
        </div>

        {/* Tradable Status */}
        <div className="flex items-center justify-between p-3 rounded-lg bg-[var(--bg-secondary)]/30">
          <span className="text-sm font-medium text-[var(--text-secondary)]">
            {t('focus.tradable')}
          </span>
          <div className="flex items-center gap-2">
            <span className={`text-xs px-2 py-0.5 rounded-full ${
              marketData.tradable
                ? 'bg-[rgba(46,106,69,0.1)] text-[var(--success)]'
                : 'bg-[rgba(159,47,33,0.1)] text-[var(--error)]'
            }`}>
              {marketData.tradable ? t('common.yes') : t('common.no')}
            </span>
            <span className="text-xs text-[var(--text-tertiary)]">
              {t('focus.activeSymbol')}: {marketData.active_symbol ? t('common.yes') : t('common.no')}
            </span>
          </div>
        </div>

        {/* Long Position */}
        {(longPos.size || shortPos.size) && (
          <div className="p-3 rounded-lg bg-[var(--bg-secondary)]/30">
            <div className="text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wide mb-2">
              {t('focus.positions')}
            </div>
            {longPos.size > 0 && (
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-[var(--success)]">
                  {t('position.long')}
                </span>
                <div className="flex items-center gap-3 text-xs font-mono">
                  <span>{formatSize(longPos.size)} @ {formatPrice(longPos.price)}</span>
                  <span className="text-[var(--text-tertiary)]">{t('position.walletExposure')} {formatPercent(longPos.wallet_exposure)}</span>
                  <span className={longPos.upnl >= 0 ? 'text-[var(--success)]' : 'text-[var(--error)]'}>
                    {t('position.unrealizedPnl')} {formatNumber(longPos.upnl)}
                  </span>
                </div>
              </div>
            )}
            {shortPos.size > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-[var(--error)]">
                  {t('position.short')}
                </span>
                <div className="flex items-center gap-3 text-xs font-mono">
                  <span>{formatSize(shortPos.size)} @ {formatPrice(shortPos.price)}</span>
                  <span className="text-[var(--text-tertiary)]">{t('position.walletExposure')} {formatPercent(shortPos.wallet_exposure)}</span>
                  <span className={shortPos.upnl >= 0 ? 'text-[var(--success)]' : 'text-[var(--error)]'}>
                    {t('position.unrealizedPnl')} {formatNumber(shortPos.upnl)}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* EMA Bands */}
        {marketData.ema_bands && (
          <div className="p-3 rounded-lg bg-[var(--bg-secondary)]/30">
            <div className="text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wide mb-2">
              {t('focus.emaBands')}
            </div>
            {marketData.ema_bands.long && (
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-[var(--text-secondary)]">{t('position.long')}</span>
                <span className="text-[var(--text-primary)]">
                  {formatPrice(marketData.ema_bands.long.lower)} - {formatPrice(marketData.ema_bands.long.upper)}
                </span>
              </div>
            )}
            {marketData.ema_bands.short && (
              <div className="flex items-center justify-between text-xs font-mono mt-1">
                <span className="text-[var(--text-secondary)]">{t('position.short')}</span>
                <span className="text-[var(--text-primary)]">
                  {formatPrice(marketData.ema_bands.short.lower)} - {formatPrice(marketData.ema_bands.short.upper)}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Approval Status */}
        {marketData.approved && (
          <div className="p-3 rounded-lg bg-[var(--bg-secondary)]/30">
            <div className="text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wide mb-2">
              {t('focus.approvals')}
            </div>
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-secondary)]">{t('position.long')}:</span>
                <span className={`px-2 py-0.5 rounded-full ${
                  marketData.approved.long
                    ? 'bg-[rgba(46,106,69,0.1)] text-[var(--success)]'
                    : 'bg-[var(--bg-secondary)] text-[var(--text-tertiary)]'
                }`}>
                  {marketData.approved.long ? '✓' : '✗'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-secondary)]">{t('position.short')}:</span>
                <span className={`px-2 py-0.5 rounded-full ${
                  marketData.approved.short
                    ? 'bg-[rgba(46,106,69,0.1)] text-[var(--success)]'
                    : 'bg-[var(--bg-secondary)] text-[var(--text-tertiary)]'
                }`}>
                  {marketData.approved.short ? '✓' : '✗'}
                </span>
              </div>
            </div>
            {marketData.ignored && (
              <div className="flex items-center justify-between text-xs mt-2">
                <div className="flex items-center gap-2">
                  <span className="text-[var(--text-secondary)]">{t('focus.ignoredLong')}:</span>
                  <span className="text-[var(--text-tertiary)]">
                    {marketData.ignored.long ? '✓' : '✗'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[var(--text-secondary)]">{t('focus.ignoredShort')}:</span>
                  <span className="text-[var(--text-tertiary)]">
                    {marketData.ignored.short ? '✓' : '✗'}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
