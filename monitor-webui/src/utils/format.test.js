import { describe, expect, it } from 'vitest'
import {
  PLACEHOLDER,
  formatAgeMs,
  formatClockTime,
  formatMoney,
  formatNumber,
  formatPrice,
  formatRatioPercent,
  formatRelativeTime,
  formatSize,
  formatUptime,
} from './format'

describe('缺失数据占位', () => {
  it('所有格式化函数对 null/undefined 返回占位符而不是零值', () => {
    for (const fn of [formatPrice, formatSize, formatNumber, formatRatioPercent, formatMoney, formatAgeMs, formatClockTime]) {
      expect(fn(null)).toBe(PLACEHOLDER)
      expect(fn(undefined)).toBe(PLACEHOLDER)
    }
    expect(formatUptime(null, (key) => key)).toBe(PLACEHOLDER)
    expect(formatAgeMs(NaN)).toBe(PLACEHOLDER)
    expect(formatPrice(Infinity)).toBe(PLACEHOLDER)
  })
})

describe('formatPrice', () => {
  it('币价小于 1 时保留 6 位小数，其余保留 2 位', () => {
    expect(formatPrice(0.1234567)).toBe('0.123457')
    expect(formatPrice(1)).toBe('1.00')
    expect(formatPrice(65432.1)).toBe('65432.10')
  })

  it('价格 0 是有效值，不应被视为缺失', () => {
    expect(formatPrice(0)).toBe('0.000000')
  })
})

describe('formatMoney', () => {
  it('按语言环境添加千分位并保留两位小数', () => {
    expect(formatMoney(1234.5, 'en-US')).toBe('$1,234.50')
    expect(formatMoney(-20, 'en-US')).toBe('$-20.00')
  })

  it('金额 0 是有效值', () => {
    expect(formatMoney(0, 'en-US')).toBe('$0.00')
  })
})

describe('formatAgeMs', () => {
  it('按量级切换 ms/s/m/h 单位', () => {
    expect(formatAgeMs(850)).toBe('850ms')
    expect(formatAgeMs(1500)).toBe('1.5s')
    expect(formatAgeMs(90000)).toBe('1.5m')
    expect(formatAgeMs(7200000)).toBe('2.0h')
  })
})

describe('formatUptime', () => {
  const t = (key, options) => `${key}:${JSON.stringify(options)}`

  it('超过一天时使用天/小时文案', () => {
    const uptimeMs = (2 * 86400 + 3 * 3600) * 1000
    expect(formatUptime(uptimeMs, t)).toBe('time.daysHours:{"days":2,"hours":3}')
  })

  it('不足一天时使用小时/分钟文案', () => {
    const uptimeMs = (5 * 3600 + 42 * 60) * 1000
    expect(formatUptime(uptimeMs, t)).toBe('time.hoursMinutes:{"hours":5,"minutes":42}')
  })

  it('运行时间为 0 时视为缺失', () => {
    expect(formatUptime(0, t)).toBe(PLACEHOLDER)
  })
})

describe('formatRelativeTime', () => {
  const t = (key, options) => (options?.count == null ? key : `${key}:${options.count}`)

  it('按时间差选择相对时间文案', () => {
    expect(formatRelativeTime(100000, 99000, t)).toBe('time.justNow')
    expect(formatRelativeTime(100000, 100000 - 5 * 60000, t)).toBe('time.minutesAgo:5')
    expect(formatRelativeTime(100000, 100000 - 3 * 3600000, t)).toBe('time.hoursAgo:3')
  })

  it('缺少时间戳时返回无数据文案', () => {
    expect(formatRelativeTime(100000, null, t)).toBe('common.noData')
  })
})

describe('formatClockTime', () => {
  it('按语言环境渲染本地时间', () => {
    const ts = Date.UTC(2026, 0, 2, 3, 4, 5)
    expect(formatClockTime(ts, 'en-GB')).toMatch(/\d{2}:\d{2}:\d{2}/)
  })
})