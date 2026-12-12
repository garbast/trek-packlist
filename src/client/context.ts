import type { TrekHostContext } from './trek';
import { systemFor, type FormatEnv } from './format';
import { pickLanguage, type Language } from './i18n';

export interface TrekContext {
  userId: string | null;
  userName: string;
  locale: string;
  language: Language;
  dir: 'ltr' | 'rtl';
  currency: string | undefined;
  format: FormatEnv;
}

export function normalizeContext(raw: TrekHostContext): TrekContext {
  const locale = raw.formats?.locale ?? raw.locale ?? 'en';
  return {
    userId: raw.userId ? String(raw.userId) : null,
    userName: raw.user?.name ?? '',
    locale,
    language: pickLanguage(raw.locale ?? locale),
    dir: raw.dir === 'rtl' ? 'rtl' : 'ltr',
    currency: raw.formats?.currency,
    format: { locale, system: systemFor(raw.formats?.distanceUnit) },
  };
}
