import React from 'react'
import { useTranslation } from 'react-i18next'

export default function Settings() {
  const { t, i18n } = useTranslation()

  const handleLanguageChange = (e) => {
    const newLang = e.target.value
    i18n.changeLanguage(newLang)
    localStorage.setItem('language', newLang)
  }

  return (
    <main className="flex-1 container-responsive py-8 md:py-12">
      <div className="max-w-2xl mx-auto">
        <h1 className="text-3xl md:text-4xl font-bold text-[var(--text-primary)] mb-8">
          {t('settings.preferences')}
        </h1>
        
        <div className="surface-elevated p-6 md:p-8">
          <div className="mb-8">
            <label className="block text-sm font-medium text-[var(--text-secondary)] mb-3">
              {t('settings.language')}
            </label>
            <div className="relative">
              <select
                value={i18n.language}
                onChange={handleLanguageChange}
                className="w-full px-4 py-3 bg-[var(--surface)] border border-[var(--border-light)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] focus:border-transparent transition-all appearance-none cursor-pointer"
              >
                <option value="en">English</option>
                <option value="zh-CN">简体中文</option>
              </select>
              <svg 
                className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-[var(--text-tertiary)] pointer-events-none" 
                fill="none" 
                viewBox="0 0 24 24" 
                stroke="currentColor"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </div>
          </div>

          <div className="pt-6 border-t border-[var(--border-light)]">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Passivbot Monitor Web UI
                </p>
                <p className="text-xs text-[var(--text-tertiary)] mt-1">
                  Version 1.0.0
                </p>
              </div>
              <div className="w-12 h-12 rounded-lg bg-gradient-to-br from-[var(--brand-primary)] to-[var(--brand-accent)] flex items-center justify-center">
                <svg className="w-7 h-7 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                </svg>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}
