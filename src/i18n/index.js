import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

const SUPPORTED_LANGUAGES = new Set(['zh-CN', 'en-US']);

const normalizeLanguage = (lang) => {
  if (SUPPORTED_LANGUAGES.has(lang)) return lang;
  if (typeof lang === 'string' && lang.toLowerCase().startsWith('zh')) return 'zh-CN';
  return 'en-US';
};

function detectSystemLanguage() {
  const systemLang = typeof navigator !== 'undefined' ? (navigator.language || 'en-US') : 'en-US';
  return normalizeLanguage(systemLang);
}

const loadLocaleBundle = async (lang) => {
  const target = normalizeLanguage(lang);
  if (i18n.hasResourceBundle(target, 'translation')) return target;
  const mod = target === 'zh-CN'
    ? await import('./locales/zh-CN.json')
    : await import('./locales/en-US.json');
  const translation = mod?.default || mod;
  i18n.addResourceBundle(target, 'translation', translation, true, true);
  return target;
};

let savedLanguage = null;
try {
  savedLanguage = typeof localStorage !== 'undefined' ? localStorage.getItem('language') : null;
} catch {
  savedLanguage = null;
}

const initialLanguage = savedLanguage ? normalizeLanguage(savedLanguage) : detectSystemLanguage();

if (!savedLanguage) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('language', initialLanguage);
    }
  } catch {
    // Ignore storage failures.
  }
}

const rawChangeLanguage = i18n.changeLanguage.bind(i18n);

export const ensureLanguageLoaded = async (lang) => {
  const target = normalizeLanguage(lang);
  await loadLocaleBundle(target);
  return target;
};

export const i18nReady = (async () => {
  await i18n
    .use(initReactI18next)
    .init({
      resources: {},
      lng: initialLanguage,
      fallbackLng: initialLanguage,
      interpolation: {
        escapeValue: false,
      },
    });
  await loadLocaleBundle(initialLanguage);
  await rawChangeLanguage(initialLanguage);
})();

let languageChangeSeq = 0;

i18n.changeLanguage = (lng, callback) => {
  if (!lng) return rawChangeLanguage(lng, callback);
  const target = normalizeLanguage(lng);
  const seq = ++languageChangeSeq;
  return i18nReady
    .then(() => loadLocaleBundle(target))
    .then(() => {
      if (seq !== languageChangeSeq) return i18n.t;
      return rawChangeLanguage(target, callback);
    });
};

export default i18n;
