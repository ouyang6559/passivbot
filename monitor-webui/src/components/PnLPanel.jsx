import React, { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { httpClient } from '../services/monitorHttpClient'

export default function PnLPanel({ exchange, user }) {
  const { t } = useTranslation()
  const [pnlData, setPnlData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [period, setPeriod] = useState('daily')

  useEffect(() => {
    if (!exchange || !user) return

    const fetchPnL = async () => {
      try {
        setLoading(true)
        setError(null)
        const data = await httpClient.fetchPnlStats({ exchange, user })
        setPnlData(data)
      } catch (err) {
        setError(err.message)
      } finally {
        setLoading(false)
      }
    }

    fetchPnL()
  }, [exchange, user])

  if (loading) {
    return (
      <div className="surface-elevated p-6 md:p-8 animate-fade-in">
        <div className="flex items-center justify-center py-12">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[var(--brand-primary)]"></div>
        </div>
      </div>
    )
  }

  if (error || !pnlData) {
    return (
      <div className="surface-elevated p-6 md:p-8 animate-fade-in">
        <div className="text-center py-12">
          <svg className="w-12 h-12 mx-auto mb-4 text-[var(--text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
          </svg>
          <p className="text-[var(--text-secondary)]">
            {error || t('pnl.unavailable', 'PnL data unavailable')}
          </p>
        </div>
      </div>
    )
  }

  const periodOptions = [
    { key: 'daily', label: t('pnl.daily', 'Daily') },
    { key: 'weekly', label: t('pnl.weekly', 'Weekly') },
    { key: 'monthly', label: t('pnl.monthly', 'Monthly') },
    { key: 'trailing_60d', label: t('pnl.60d', '60D') },
    { key: 'trailing_90d', label: t('pnl.90d', '90D') },
    { key: 'trailing_180d', label: t('pnl.180d', '180D') },
    { key: 'trailing_365d', label: t('pnl.year', 'Year') },
  ]

  const summary = pnlData.summary || {}
  const periodData = pnlData[period] || {}

  // Handle different data structures: daily/weekly/monthly are arrays, trailing windows are objects
  const dataPeriods = Array.isArray(periodData) ? periodData : [periodData]
  const currentPeriod = dataPeriods[dataPeriods.length - 1] || {}
  const symbols = Array.isArray(currentPeriod.symbols) ? currentPeriod.symbols : []

  // Build cumulative data for chart
  const cumulativeData = dataPeriods.map((p, idx) => ({
    period: p.period,
    cumulative_net: p.cum_net || 0,
    net: p.net || 0,
    index: idx
  }))

  const formatPnL = (value) => {
    if (value === null || value === undefined) return '-'
    const num = Number(value)
    const sign = num >= 0 ? '+' : ''
    return `${sign}$${num.toFixed(2)}`
  }

  const getPnLColor = (value) => {
    if (value === null || value === undefined) return 'text-[var(--text-secondary)]'
    return Number(value) >= 0 ? 'text-[var(--success)]' : 'text-[var(--error)]'
  }

  return (
    <div className="surface-premium p-6 md:p-8 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between mb-6">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-[var(--brand-primary)] to-[var(--brand-accent)] flex items-center justify-center shadow-[var(--shadow-md)]">
              <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
              </svg>
            </div>
            <h2 className="text-2xl font-bold text-[var(--text-primary)]">
              {t('pnl.title', 'PnL Statistics')}
            </h2>
          </div>
          <p className="text-sm text-[var(--text-secondary)] ml-13">
            {pnlData.exchange} · {pnlData.user}
          </p>
        </div>
      </div>

      {/* Period Selector */}
      <div className="flex flex-wrap gap-2 mb-6">
        {periodOptions.map((p) => (
          <button
            key={p.key}
            onClick={() => setPeriod(p.key)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all duration-300 ${
              period === p.key
                ? 'bg-gradient-to-r from-[var(--brand-primary)] to-[var(--brand-accent)] text-white shadow-[var(--shadow-md)] scale-105'
                : 'bg-[var(--surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:scale-105'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="metric-card">
          <div className="flex items-center gap-2 mb-2">
            <svg className="w-4 h-4 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
            </svg>
            <div className="text-xs text-[var(--text-tertiary)] font-semibold uppercase tracking-wide">{t('pnl.netPnl', 'Net PnL')}</div>
          </div>
          <div className={`text-2xl font-bold font-mono ${getPnLColor(summary.net_pnl)}`}>
            {formatPnL(summary.net_pnl)}
          </div>
        </div>
        <div className="metric-card">
          <div className="flex items-center gap-2 mb-2">
            <svg className="w-4 h-4 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
            </svg>
            <div className="text-xs text-[var(--text-tertiary)] font-semibold uppercase tracking-wide">{t('pnl.grossPnl', 'Gross PnL')}</div>
          </div>
          <div className={`text-2xl font-bold font-mono ${getPnLColor(summary.gross_pnl)}`}>
            {formatPnL(summary.gross_pnl)}
          </div>
        </div>
        <div className="metric-card">
          <div className="flex items-center gap-2 mb-2">
            <svg className="w-4 h-4 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="text-xs text-[var(--text-tertiary)] font-semibold uppercase tracking-wide">{t('pnl.fees', 'Fees')}</div>
          </div>
          <div className="text-2xl font-bold font-mono text-[var(--text-primary)]">
            ${summary.total_fees?.toFixed(2) || '0.00'}
          </div>
        </div>
        <div className="metric-card">
          <div className="flex items-center gap-2 mb-2">
            <svg className="w-4 h-4 text-[var(--brand-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
            </svg>
            <div className="text-xs text-[var(--text-tertiary)] font-semibold uppercase tracking-wide">{t('pnl.trades', 'Trades')}</div>
          </div>
          <div className="text-2xl font-bold font-mono text-[var(--text-primary)]">
            {summary.total_trades || 0}
          </div>
        </div>
      </div>

      {/* PnL Curve */}
      {cumulativeData.length > 0 && (
        <div className="chart-container mb-6">
          <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-4">
            {t('pnl.cumulativeCurve', 'Cumulative PnL Curve')}
          </h3>
          <PnLCurve data={cumulativeData} />
        </div>
      )}

      {/* Symbol Breakdown */}
      {symbols.length > 0 && (
        <div>
          <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-4">
            {t('pnl.bySymbol', 'PnL by Symbol')}
          </h3>
          <div className="overflow-x-auto -mx-6 md:-mx-8 px-6 md:px-8">
            <table className="w-full min-w-[600px]">
              <thead>
                <tr className="border-b-2 border-[var(--border-light)]">
                  <th className="text-left text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                    {t('position.symbol', 'Symbol')}
                  </th>
                  <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                    {t('pnl.netPnl', 'Net PnL')}
                  </th>
                  <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                    {t('pnl.grossPnl', 'Gross')}
                  </th>
                  <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                    {t('pnl.fees', 'Fees')}
                  </th>
                  <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                    {t('pnl.trades', 'Trades')}
                  </th>
                  <th className="text-right text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider pb-3">
                    {t('pnl.winRate', 'Win Rate')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {symbols
                  .sort((a, b) => Math.abs(b.net || 0) - Math.abs(a.net || 0))
                  .map((data) => {
                    const symbol = data.symbol
                    const winRate = data.trades > 0 ? (data.wins / data.trades) * 100 : 0
                    return (
                      <tr key={symbol} className="border-b border-[var(--border-light)] last:border-0 hover:bg-[var(--bg-secondary)]/50 transition-colors group">
                        <td className="py-4 text-sm font-bold text-[var(--text-primary)] group-hover:text-[var(--brand-primary)] transition-colors">
                          {symbol}
                        </td>
                        <td className={`py-4 text-sm font-mono text-right font-bold ${getPnLColor(data.net)}`}>
                          {formatPnL(data.net)}
                        </td>
                        <td className={`py-4 text-sm font-mono text-right ${getPnLColor(data.gross)}`}>
                          {formatPnL(data.gross)}
                        </td>
                        <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)]">
                          ${data.fee?.toFixed(2) || '0.00'}
                        </td>
                        <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)]">
                          {data.trades || 0}
                        </td>
                        <td className="py-4 text-sm font-mono text-right text-[var(--text-primary)]">
                          {winRate.toFixed(1)}%
                        </td>
                      </tr>
                    )
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

function PnLCurve({ data }) {
  if (!data || data.length === 0) return null

  const width = 800
  const height = 200
  const padding = { top: 20, right: 20, bottom: 40, left: 60 }

  const values = data.map(d => d.cumulative_net || 0)
  const minValue = Math.min(...values)
  const maxValue = Math.max(...values)
  const valueRange = maxValue - minValue || 1

  const chartWidth = width - padding.left - padding.right
  const chartHeight = height - padding.top - padding.bottom

  const points = data.map((d, i) => {
    const x = padding.left + (i / (data.length - 1)) * chartWidth
    const y = padding.top + chartHeight - ((d.cumulative_net - minValue) / valueRange) * chartHeight
    return { x, y, value: d.cumulative_net }
  })

  const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')

  const zeroY = padding.top + chartHeight - ((0 - minValue) / valueRange) * chartHeight

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[600px]">
        {/* Grid lines */}
        <line x1={padding.left} y1={zeroY} x2={width - padding.right} y2={zeroY} stroke="var(--border-light)" strokeWidth="1" strokeDasharray="4,4" />

        {/* PnL curve */}
        <path d={pathD} fill="none" stroke="var(--brand-primary)" strokeWidth="2" />

        {/* Area fill */}
        <path
          d={`${pathD} L ${points[points.length - 1].x} ${zeroY} L ${points[0].x} ${zeroY} Z`}
          fill="url(#pnlGradient)"
          opacity="0.2"
        />

        {/* Gradient definition */}
        <defs>
          <linearGradient id="pnlGradient" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="var(--brand-primary)" stopOpacity="0.4" />
            <stop offset="100%" stopColor="var(--brand-primary)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Y-axis labels */}
        <text x={padding.left - 10} y={padding.top} textAnchor="end" className="text-xs fill-[var(--text-tertiary)]">
          ${maxValue.toFixed(2)}
        </text>
        <text x={padding.left - 10} y={height - padding.bottom} textAnchor="end" className="text-xs fill-[var(--text-tertiary)]">
          ${minValue.toFixed(2)}
        </text>

        {/* X-axis labels */}
        {data.length > 0 && (
          <>
            <text x={padding.left} y={height - padding.bottom + 20} textAnchor="middle" className="text-xs fill-[var(--text-tertiary)]">
              {data[0].period}
            </text>
            <text x={width - padding.right} y={height - padding.bottom + 20} textAnchor="middle" className="text-xs fill-[var(--text-tertiary)]">
              {data[data.length - 1].period}
            </text>
          </>
        )}
      </svg>
    </div>
  )
}
