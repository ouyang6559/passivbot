import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './locales/en.json'
import zhCN from './locales/zh-CN.json'

const savedLanguage = localStorage.getItem('language')
const browserLanguage = navigator.language.startsWith('zh') ? 'zh-CN' : 'en'

// 开发环境缺失翻译时报警；生产环境回退英文并静默
const missingKeyHandler = import.meta.env.DEV
  ? (lngs, ns, key) => console.warn(`[i18n] missing key: ${key} (${lngs.join(', ')})`)
  : undefined

i18n
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      'zh-CN': { translation: zhCN },
    },
    lng: savedLanguage || browserLanguage,
    fallbackLng: 'en',
    // saveMissing 才会触发 missingKeyHandler，仅开发环境开启缺失文案告警
    saveMissing: import.meta.env.DEV,
    missingKeyHandler,
    interpolation: {
      escapeValue: false,
    },
  })

export default i18n
