import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { ZH } from './zh';

/**
 * Two languages. The English text is the lookup key, so a string that has no
 * translation yet still shows correctly in English. Placeholders use {name}.
 */
export type Lang = 'en' | 'zh';

const STORAGE_KEY = 'patchgeist.lang';

interface I18nValue {
  readonly lang: Lang;
  readonly locale: string;
  setLang(lang: Lang): void;
  t(key: string, vars?: Record<string, string | number>): string;
}

const I18nContext = createContext<I18nValue | null>(null);

function initialLang(): Lang {
  return localStorage.getItem(STORAGE_KEY) === 'zh' ? 'zh' : 'en';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);

  const value = useMemo<I18nValue>(() => {
    const setLang = (next: Lang) => {
      localStorage.setItem(STORAGE_KEY, next);
      document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
      setLangState(next);
    };
    const t = (key: string, vars?: Record<string, string | number>): string => {
      const text = lang === 'zh' ? (ZH[key] ?? key) : key;
      if (!vars) return text;
      return text.replace(/\{(\w+)\}/g, (_match, name: string) => String(vars[name] ?? `{${name}}`));
    };
    return { lang, locale: lang === 'zh' ? 'zh-CN' : 'en-US', setLang, t };
  }, [lang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside LanguageProvider');
  return value;
}
