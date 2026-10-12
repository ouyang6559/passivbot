// 统一格式化工具：数据缺失时一律返回占位符，禁止把缺失值伪造成 0。
export const PLACEHOLDER = '--'

function isMissing(value) {
  return value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))
}

// 价格：小于 1 的币价保留 6 位小数，其余保留 2 位
export function formatPrice(value) {
  if (isMissing(value)) return PLACEHOLDER
  return Number(value) < 1 ? Number(value).toFixed(6) : Number(value).toFixed(2)
}

export function formatSize(value, digits = 6) {
  if (isMissing(value)) return PLACEHOLDER
  return Number(value).toFixed(digits)
}

export function formatNumber(value, digits = 2) {
  if (isMissing(value)) return PLACEHOLDER
  return Number(value).toFixed(digits)
}

// 比率转百分比：0.1234 -> "12.34%"
export function formatRatioPercent(value, digits = 2) {
  if (isMissing(value)) return PLACEHOLDER
  return `${(Number(value) * 100).toFixed(digits)}%`
}

export function formatMoney(value, locale) {
  if (isMissing(value)) return PLACEHOLDER
  return `$${Number(value).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function formatAgeMs(ageMs) {
  if (isMissing(ageMs)) return PLACEHOLDER
  if (ageMs < 1000) return `${Math.round(ageMs)}ms`
  if (ageMs < 60000) return `${(ageMs / 1000).toFixed(1)}s`
  if (ageMs < 3600000) return `${(ageMs / 60000).toFixed(1)}m`
  return `${(ageMs / 3600000).toFixed(1)}h`
}

export function formatClockTime(ts, locale) {
  if (isMissing(ts)) return PLACEHOLDER
  return new Date(ts).toLocaleTimeString(locale)
}

export function formatUptime(uptimeMs, t) {
  if (isMissing(uptimeMs) || uptimeMs <= 0) return PLACEHOLDER
  const seconds = Math.floor(uptimeMs / 1000)
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return t('time.daysHours', { days, hours })
  return t('time.hoursMinutes', { hours, minutes })
}

export function formatRelativeTime(now, ts, t) {
  if (isMissing(now) || isMissing(ts)) return t('common.noData')
  const seconds = Math.floor((now - ts) / 1000)
  if (seconds < 60) return t('time.justNow')
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t('time.minutesAgo', { count: minutes })
  return t('time.hoursAgo', { count: Math.floor(minutes / 60) })
}