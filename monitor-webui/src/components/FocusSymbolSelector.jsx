import React from 'react'
import { useTranslation } from 'react-i18next'

export default function FocusSymbolSelector({ market, positions, focusSymbol, onFocusChange }) {
  const { t } = useTranslation()

  // Get all symbols from market data
  const symbols = Object.keys(market || {}).sort()

  // Get symbols with positions
  const symbolsWithPositions = Object.keys(positions || {}).sort()

  // Combine and deduplicate
  const allSymbols = [...new Set([...symbols, ...symbolsWithPositions])].sort()

  return (
    <div className="surface-elevated p-4 md:p-6 mb-6 animate-fade-in">
      <div className="flex flex-col md:flex-row md:items-center gap-4">
        <div className="flex-1">
          <label className="block text-sm font-semibold text-[var(--text-secondary)] mb-2">
            {t('focus.title', 'Focus Symbol')}
          </label>
          <select
            value={focusSymbol || ''}
            onChange={(e) => onFocusChange(e.target.value || null)}
            className="w-full px-4 py-3 bg-[var(--surface)] border border-[var(--border-light)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] focus:border-transparent transition-all"
          >
            <option value="">{t('focus.auto', 'Auto')}</option>
            {allSymbols.map(symbol => (
              <option key={symbol} value={symbol}>
                {symbol}
                {symbolsWithPositions.includes(symbol) ? ' ⭐' : ''}
              </option>
            ))}
          </select>
        </div>
        {focusSymbol && (
          <button
            onClick={() => onFocusChange(null)}
            className="px-4 py-3 bg-[var(--bg-secondary)] hover:bg-[var(--bg-tertiary)] text-[var(--text-primary)] rounded-lg font-medium transition-colors"
          >
            {t('focus.clear', 'Clear Focus')}
          </button>
        )}
      </div>
    </div>
  )
}
