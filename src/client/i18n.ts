const en = {
  'app.title': 'Gear Closet',
  'nav.lists': 'My lists',
  'nav.closet': 'Closet',
  'nav.myCloset': 'My closet',
  'nav.sharedClosets': 'Shared closets',
  'nav.shares': 'Shares',
  'nav.redeem': 'Redeem code',
  'view.lists': 'My lists',
  'view.list': 'List',
  'view.closet': 'My closet',
  'view.sharedClosets': 'Shared closets',
  'view.shares': 'Shares',
  'view.redeem': 'Redeem code',
  'closet.itemCount': '{count} items',
  'error.bad_request': 'The request was invalid.',
  'error.forbidden': 'You do not have access to this.',
  'error.not_found': 'Not found.',
  'error.conflict': 'This conflicts with the current state. Reload and try again.',
  'error.internal': 'Something went wrong.',
} as const;

export type MessageKey = keyof typeof en;
export type Language = 'de' | 'en';

const de: Record<MessageKey, string> = {
  'app.title': 'Ausrüstung',
  'nav.lists': 'Meine Listen',
  'nav.closet': 'Ausrüstungsschrank',
  'nav.myCloset': 'Mein Schrank',
  'nav.sharedClosets': 'Geteilte Schränke',
  'nav.shares': 'Freigaben',
  'nav.redeem': 'Code einlösen',
  'view.lists': 'Meine Listen',
  'view.list': 'Liste',
  'view.closet': 'Mein Schrank',
  'view.sharedClosets': 'Geteilte Schränke',
  'view.shares': 'Freigaben',
  'view.redeem': 'Code einlösen',
  'closet.itemCount': '{count} Gegenstände',
  'error.bad_request': 'Die Anfrage war ungültig.',
  'error.forbidden': 'Dafür fehlt dir der Zugriff.',
  'error.not_found': 'Nicht gefunden.',
  'error.conflict': 'Das passt nicht zum aktuellen Stand. Neu laden und erneut versuchen.',
  'error.internal': 'Etwas ist schiefgelaufen.',
};

export const messages: Record<Language, Record<MessageKey, string>> = { de, en };

let language: Language = 'en';

export function pickLanguage(locale: string | undefined | null): Language {
  return locale?.toLowerCase().startsWith('de') ? 'de' : 'en';
}

export function setLanguage(next: Language): void {
  language = next;
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const template = messages[language][key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}
