import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMonitor } from '../context/MonitorContext'
import BotCard from '../components/BotCard'

export default function Dashboard() {
  const { t } = useTranslation()
  const { bots } = useMonitor()
  const [searchTerm, setSearchTerm] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')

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
      <div className="mb-8 md:mb-12">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-6">
          <div>
            <h1 className="text-3xl md:text-4xl lg:text-5xl text-[var(--text-primary)] mb-2">
              {t('bot.overview')}
            </h1>
            <p className="text-[var(--text-secondary)] text-base md:text-lg">
              {filteredBots.length} {t('bot.overview')} · {statusCounts.active} {t('status.active')}
            </p>
          </div>
          
          {/* Status Filter Pills */}
          <div className="flex gap-2 overflow-x-auto pb-2 md:pb-0">
            {[
              { value: 'all', label: 'All', count: statusCounts.all },
              { value: 'active', label: t('status.active'), count: statusCounts.active },
              { value: 'stale', label: t('status.stale'), count: statusCounts.stale },
              { value: 'offline', label: t('status.offline'), count: statusCounts.offline },
            ].map((filter) => (
              <button
                key={filter.value}
                onClick={() => setStatusFilter(filter.value)}
                className={`px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-all ${
                  statusFilter === filter.value
                    ? 'bg-[var(--brand-primary)] text-white shadow-[var(--shadow-md)]'
                    : 'bg-[var(--surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] border border-[var(--border-light)]'
                }`}
              >
                {filter.label} ({filter.count})
              </button>
            ))}
          </div>
        </div>

        {/* Search Bar */}
        <div className="relative group">
          <svg 
            className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-[var(--text-tertiary)] group-focus-within:text-[var(--brand-primary)] transition-colors duration-200" 
            fill="none" 
            viewBox="0 0 24 24" 
            stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            placeholder={t('bot.searchPlaceholder')}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-12 pr-4 py-3 md:py-4 bg-[var(--surface)] border border-[var(--border-light)] rounded-xl text-[var(--text-primary)] placeholder-[var(--text-tertiary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] focus:border-transparent transition-all duration-200 shadow-sm hover:shadow-md focus:shadow-md"
          />
        </div>
      </div>

      {/* Bot Grid */}
      {filteredBots.length === 0 ? (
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
                ? 'Try adjusting your filters to find what you\'re looking for' 
                : 'No bots are currently connected. Check your Passivbot instances and ensure they are running.'}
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
