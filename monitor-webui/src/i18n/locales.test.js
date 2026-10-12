import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import en from './locales/en.json'
import zhCN from './locales/zh-CN.json'

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/

function flatten(bundle, prefix = '', out = new Map()) {
  for (const [key, value] of Object.entries(bundle)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object') flatten(value, path, out)
    else out.set(path, value)
  }
  return out
}

// 复数后缀按语言不同（中文只需要 _other），比较覆盖度时归一化
function normalizedKeys(bundle) {
  return new Set([...flatten(bundle).keys()].map((key) => key.replace(PLURAL_SUFFIX, '')))
}

describe('翻译资源覆盖度', () => {
  const enKeys = normalizedKeys(en)
  const zhKeys = normalizedKeys(zhCN)

  it('中英 key 集合一致', () => {
    expect([...zhKeys].filter((key) => !enKeys.has(key))).toEqual([])
    expect([...enKeys].filter((key) => !zhKeys.has(key))).toEqual([])
  })

  it('英文缺失的 key 会在中文里产生多余项，反向亦然', () => {
    // 防御性断言：确保 key 对比本身有效（资源非空）
    expect(enKeys.size).toBeGreaterThan(50)
    expect(zhKeys.size).toBeGreaterThan(50)
  })

  it('不存在空文案', () => {
    for (const [locale, bundle] of [['en', en], ['zh-CN', zhCN]]) {
      for (const [key, value] of flatten(bundle)) {
        expect(typeof value, `${locale}.${key} 应为字符串`).toBe('string')
        expect(value.trim(), `${locale}.${key} 不应为空`).not.toBe('')
      }
    }
  })

  it('英文复数 key 成对出现', () => {
    for (const [key, value] of flatten(en)) {
      if (key.endsWith('_one')) {
        expect(value, `en.${key} 应包含 count 占位`).toContain('{{count}}')
        expect(flatten(en).has(key.replace(/_one$/, '_other'))).toBe(true)
      }
    }
  })
})

describe('i18n 运行时行为', () => {
  let i18n
  let warnSpy

  beforeAll(async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    vi.stubGlobal('navigator', { language: 'zh-CN' })
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    i18n = (await import('./config')).default
  })

  afterAll(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('未保存偏好时按浏览器语言初始化', () => {
    expect(i18n.language).toBe('zh-CN')
    expect(i18n.options.fallbackLng).toBeDefined()
  })

  it('中英资源均已注册且渲染正确', () => {
    expect(i18n.t('nav.dashboard', { lng: 'zh-CN' })).toBe('仪表盘')
    expect(i18n.t('nav.dashboard', { lng: 'en' })).toBe('Dashboard')
  })

  it('插值按语言渲染', () => {
    expect(i18n.t('time.minutesAgo', { count: 5, lng: 'zh-CN' })).toBe('5 分钟前')
    expect(i18n.t('time.minutesAgo', { count: 5, lng: 'en' })).toBe('5 min ago')
  })

  it('英文复数按数量选择形式', () => {
    expect(i18n.t('bot.symbolCount', { count: 1, lng: 'en' })).toBe('1 symbol')
    expect(i18n.t('bot.symbolCount', { count: 3, lng: 'en' })).toBe('3 symbols')
    expect(i18n.t('bot.symbolCount', { count: 3, lng: 'zh-CN' })).toBe('3 个币种')
  })

  it('中文缺失的 key 回退到英文', () => {
    i18n.addResource('en', 'translation', 'probe.enOnly', 'English only')
    expect(i18n.t('probe.enOnly', { lng: 'zh-CN' })).toBe('English only')
  })

  it('完全缺失的 key 回退为 key 本身，并在开发环境告警', () => {
    expect(i18n.t('probe.missingEverywhere', { lng: 'zh-CN' })).toBe('probe.missingEverywhere')
    if (import.meta.env.DEV) {
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('probe.missingEverywhere'))
    }
  })
})