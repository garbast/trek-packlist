import { useEffect, useState } from 'preact/hooks';
import { setCurrency } from './api';
import { normalizeContext, type TrekContext } from './context';
import { setLanguage, t, type MessageKey } from './i18n';
import { ClosetView } from './views/ClosetView';

export type NavView = 'lists' | 'list' | 'closet' | 'shares' | 'redeem';
export interface Nav {
  view: NavView;
  id?: string;
}

const VIEWS: readonly NavView[] = ['lists', 'list', 'closet', 'shares', 'redeem'];
const DEFAULT_NAV: Nav = { view: 'lists' };
/** Reserved closet id (real ids are UUIDs): the closets other users shared with me. */
export const SHARED_CLOSETS = 'shared';

export function parseNav(value: unknown): Nav {
  const v = value as { view?: unknown; id?: unknown } | null;
  if (!v || !VIEWS.includes(v.view as NavView)) return DEFAULT_NAV;
  return typeof v.id === 'string' ? { view: v.view as NavView, id: v.id } : { view: v.view as NavView };
}

function viewTitle(nav: Nav): string {
  if (nav.view === 'closet' && nav.id === SHARED_CLOSETS) return t('view.sharedClosets');
  return t(`view.${nav.view}` as MessageKey);
}

interface Entry {
  label: MessageKey;
  nav: Nav;
}

const LISTS: Entry = { label: 'nav.lists', nav: { view: 'lists' } };
const CLOSET: Entry[] = [
  { label: 'nav.myCloset', nav: { view: 'closet' } },
  { label: 'nav.sharedClosets', nav: { view: 'closet', id: SHARED_CLOSETS } },
];
const OTHER: Entry[] = [
  { label: 'nav.shares', nav: { view: 'shares' } },
  { label: 'nav.redeem', nav: { view: 'redeem' } },
];

const same = (a: Nav, b: Nav) => a.view === b.view && a.id === b.id;

function Sidebar({ nav, go }: { nav: Nav; go: (next: Nav) => void }) {
  const link = (entry: Entry) => {
    const current = same(entry.nav, nav);
    return (
      <button
        key={entry.label}
        type="button"
        class={`trek-btn ${current ? 'trek-btn--secondary' : 'trek-btn--ghost'}`}
        aria-current={current ? 'page' : undefined}
        onClick={() => go(entry.nav)}
      >
        {t(entry.label)}
      </button>
    );
  };
  return (
    <nav class="trek-glass trek-stack" style="padding:12px;min-width:180px" aria-label={t('app.title')}>
      {link(LISTS)}
      <span class="trek-muted">{t('nav.closet')}</span>
      {CLOSET.map(link)}
      {OTHER.map(link)}
    </nav>
  );
}

// Tasks 17-18 replace the remaining placeholders with the real views.
function Content({ nav, ctx, go }: { nav: Nav; ctx: TrekContext; go: (next: Nav) => void }) {
  if (nav.view === 'closet') {
    return <ClosetView key={nav.id ?? 'own'} ctx={ctx} closetId={nav.id} onOpen={(id) => go({ view: 'closet', id })} />;
  }
  return <h1 class="trek-title">{viewTitle(nav)}</h1>;
}

export function App() {
  const [ctx, setCtx] = useState<TrekContext | null>(null);
  const [nav, setNav] = useState<Nav>(DEFAULT_NAV);

  useEffect(() => {
    Promise.resolve(trek.session.get('nav')).then(
      (stored) => setNav(parseNav(stored)),
      () => {},
    );
    return trek.onContext((raw) => {
      const next = normalizeContext(raw);
      setLanguage(next.language);
      setCurrency(next.currency);
      document.documentElement.dir = next.dir;
      document.documentElement.lang = next.language;
      document.title = t('app.title');
      setCtx(next);
    });
  }, []);

  const go = (next: Nav) => {
    setNav(next);
    Promise.resolve(trek.session.set('nav', next)).catch(() => {});
  };

  if (!ctx) return null;
  return (
    <div class="trek-cluster" style="align-items:flex-start;gap:16px;padding:16px">
      <Sidebar nav={nav} go={go} />
      <main style="flex:1;min-width:0">
        <Content nav={nav} ctx={ctx} go={go} />
      </main>
    </div>
  );
}
