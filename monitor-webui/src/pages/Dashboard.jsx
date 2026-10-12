import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMonitor } from '../context/monitorState'
import BotCard from '../components/BotCard'
import { DashboardSkeleton } from '../components/Skeleton'

export default function Dashboard() {
  const { t } = useTranslation()
  const { bots, connectionState, snapshotError, snapshotLoading, reconnect } = useMonitor()
  const [searchTerm, setSearchTerm] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  
  // Show skeleton while connecting
  if ((connectionState === 'connecting' || snapshotLoading) && bots.size === 0) {
    return <DashboardSkeleton />
  }

  const botList = Array.from(bots.entries()).map(([key, data]) => ({
    key,
    ...data,
  }))

  const filteredBots = botList.filter(bot => {
    const matchesSearch = bot.key.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         (bot.payload?.meta?.user || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
                         (bot.payload?.meta?.exchange || '').toLowerCase().includes(searchTerm.toLowerCase())
    
    const status = bot.relay?.status || 'unknown'
    const matchesStatus = statusFilter === 'all' || status === statusFilter
    
    return matchesSearch && matchesStatus
  })

  const statusCounts = {
    all: botList.length,
    active: botList.filter(b => b.relay?.status === 'active').length,
    stale: botList.filter(b => b.relay?.status === 'stale').length,
    offline: botList.filter(b => b.relay?.status === 'offline').length,
  }

  return (
    <main className="flex-1 container-responsive py-8 md:py-12">
      {/* Header Section */}
      <div className="mb-8 md:mb-12 relative">
        {/* Decorative gradient orbs（裁剪在容器内，避免窄屏出现横向滚动） */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-20 -left-20 w-40 h-40 bg-gradient-to-br from-[var(--brand-primary)]/10 to-transparent rounded-full blur-3xl"></div>
          <div className="absolute -top-10 -right-10 w-32 h-32 bg-gradient-to-bl from-[var(--brand-accent)]/8 to-transparent rounded-full blur-2xl"></div>
        </div>
        
        <div className="relative flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-6">
          <div className="animate-fade-in">
            <h1 className="text-3xl md:text-4xl lg:text-5xl font-bold mb-2 bg-gradient-to-r from-[var(--text-primary)] via-[var(--brand-primary)] to-[var(--text-primary)] bg-clip-text text-transparent">
              {t('bot.overview')}
            </h1>
            <div className="flex items-center gap-3 text-[var(--text-secondary)] text-base md:text-lg">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-[var(--success)] animate-pulse"></div>
                <span className="font-medium">{statusCounts.active}</span>
                <span>{t('status.active')}</span>
              </div>
              <span className="text-[var(--border-medium)]">·</span>
              <span>{t('bot.botCount', { count: filteredBots.length })}</span>
            </div>
          </div>
          
          {/* Status Filter Pills */}
          <div className="flex gap-2 overflow-x-auto pb-2 md:pb-0 animate-fade-in" style={{ animationDelay: '100ms' }}>
            {[
              { value: 'all', label: t('status.all'), count: statusCounts.all, color: 'var(--text-primary)' },
              { value: 'active', label: t('status.active'), count: statusCounts.active, color: 'var(--success)' },
              { value: 'stale', label: t('status.stale'), count: statusCounts.stale, color: 'var(--warning)' },
              { value: 'offline', label: t('status.offline'), count: statusCounts.offline, color: 'var(--error)' },
            ].map((filter) => (
              <button
                key={filter.value}
                onClick={() => setStatusFilter(filter.value)}
                className={`relative px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-all duration-300 overflow-hidden group ${
                  statusFilter === filter.value
                    ? 'bg-[var(--brand-primary)] text-white shadow-[var(--shadow-md)] scale-105'
                    : 'bg-[var(--surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:scale-105'
                }`}
              >
                {statusFilter === filter.value && (
                  <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/10 to-transparent animate-shimmer"></div>
                )}
                <span className="relative flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: statusFilter === filter.value ? 'white' : filter.color }}></span>
                  {filter.label}
                  <span className={`px-1.5 py-0.5 rounded text-xs ${
                    statusFilter === filter.value
                      ? 'bg-white/20'
                      : 'bg-[var(--bg-secondary)]'
                  }`}>
                    {filter.count}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Search Bar */}
        <div className="relative group">
          <div className="absolute inset-0 bg-gradient-to-r from-[var(--brand-primary)]/0 via-[var(--brand-primary)]/5 to-[var(--brand-primary)]/0 rounded-xl opacity-0 group-focus-within:opacity-100 transition-opacity duration-500 pointer-events-none" />
          <svg 
            className="absolute left-5 top-1/2 -translate-y-1/2 w-5 h-5 text-[var(--text-tertiary)] group-focus-within:text-[var(--brand-primary)] transition-all duration-300 group-focus-within:scale-110" 
            fill="none" 
            viewBox="0 0 24 24" 
            stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            placeholder={t('bot.searchPlaceholder')}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-14 pr-4 py-4 md:py-5 bg-[var(--surface-elevated)] border-2 border-[var(--border-light)] rounded-xl text-[var(--text-primary)] placeholder-[var(--text-tertiary)] focus:outline-none focus:border-[var(--brand-primary)] transition-all duration-300 shadow-sm hover:shadow-md focus:shadow-lg font-medium"
          />
        </div>
      </div>

      {/* Bot Grid */}
      {filteredBots.length === 0 && snapshotError && botList.length === 0 ? (
        <section className="surface-elevated p-8 md:p-12 text-center" role="alert">
          <h2 className="text-xl font-semibold text-[var(--text-primary)] mb-2">{t('connection.snapshotFailed')}</h2>
          <p className="text-[var(--text-secondary)] mb-5">{t('connection.snapshotFailedHint')}</p>
          <button
            type="button"
            onClick={reconnect}
            className="min-h-[44px] px-5 rounded-lg bg-[var(--brand-primary)] text-white font-semibold"
          >
            {t('common.retry')}
          </button>
        </section>
      ) : filteredBots.length === 0 ? (
        <div className="surface-elevated p-12 md:p-16 text-center animate-scale-in relative overflow-hidden">
          {/* Decorative background pattern */}
          <div className="absolute inset-0 opacity-5">
            <div className="absolute top-0 left-0 w-64 h-64 bg-gradient-to-br from-[var(--brand-primary)] to-transparent rounded-full -translate-x-32 -translate-y-32"></div>
            <div className="absolute bottom-0 right-0 w-64 h-64 bg-gradient-to-tl from-[var(--brand-accent)] to-transparent rounded-full translate-x-32 translate-y-32"></div>
          </div>
          
          <div className="relative z-10">
            <div className="relative w-24 h-24 mx-auto mb-6">
              <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[var(--brand-primary)] to-[var(--brand-accent)] opacity-20 blur-xl animate-pulse"></div>
              <div className="relative w-full h-full rounded-full bg-gradient-to-br from-[var(--bg-secondary)] to-[var(--bg-tertiary)] flex items-center justify-center shadow-lg">
                <svg className="w-12 h-12 text-[var(--text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
            </div>
            <h3 className="text-2xl md:text-3xl font-semibold text-[var(--text-primary)] mb-3">
              {t('bot.noBots')}
            </h3>
            <p className="text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
              {searchTerm || statusFilter !== 'all' 
                ? t('dashboard.adjustFilters') 
                : t('dashboard.noBotsHint')}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
          {filteredBots.map((bot, index) => (
            <div 
              key={bot.key} 
              className="animate-fade-in"
              style={{ animationDelay: `${index * 50}ms` }}
            >
              <BotCard bot={bot} botKey={bot.key} />
            </div>
          ))}
        </div>
      )}
    </main>
  )
}
