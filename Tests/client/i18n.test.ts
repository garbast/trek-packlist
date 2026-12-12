import { describe, expect, it } from 'vitest';
import { messages, pickLanguage, setLanguage, t } from '../../src/client/i18n';

describe('i18n', () => {
  it('de and en define the same keys', () => {
    expect(Object.keys(messages.de).sort()).toEqual(Object.keys(messages.en).sort());
  });

  it('t interpolates vars', () => {
    setLanguage('en');
    expect(t('closet.itemCount', { count: 3 })).toBe('3 items');
  });

  it('picks German for de locales and English otherwise', () => {
    expect(pickLanguage('de-AT')).toBe('de');
    expect(pickLanguage('fr')).toBe('en');
    expect(pickLanguage(undefined)).toBe('en');
    setLanguage('de');
    expect(t('app.title')).toBe('Ausrüstung');
  });
});
