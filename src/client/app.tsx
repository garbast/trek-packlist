import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { setCurrency } from './api';
import { normalizeContext, type TrekContext } from './context';
import { setLanguage, t, type MessageKey } from './i18n';
import { offline } from './offline';
import { ClosetView } from './views/ClosetView';
import { ListsView } from './views/ListsView';
import { ListView } from './views/ListView';
import { RejectedModal } from './views/OfflineStatus';
import { RedeemView } from './views/RedeemView';
import { SharesView } from './views/SharesView';

export type NavView = 'lists' | 'list' | 'closet' | 'shares' | 'redeem';
export interface Nav {
  view: NavView;
  id?: string;
  /** Closet view only: the list preselected as target for "+ from closet". */
  target?: string;
}

const VIEWS: readonly NavView[] = ['lists', 'list', 'closet', 'shares', 'redeem'];
const DEFAULT_NAV: Nav = { view: 'lists' };
/** Reserved closet id (real ids are UUIDs): the closets other users shared with me. */
export const SHARED_CLOSETS = 'shared';

export function parseNav(value: unknown): Nav {
  const v = value as { view?: unknown; id?: unknown } | null;
  if (!v || !VIEWS.includes(v.view as NavView)) return DEFAULT_NAV;
  const nav: Nav = { view: v.view as NavView };
  if (typeof v.id === 'string') nav.id = v.id;
  const target = (value as { target?: unknown }).target;
  if (nav.view === 'closet' && typeof target === 'string') nav.target = target;
  return nav;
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

const same = (a: Nav, b: Nav) => a.view === b.view && a.id === b.id && a.target === b.target;

function Sidebar({ nav, go, compact }: { nav: Nav; go: (next: Nav) => void; compact: boolean }) {
  const link = (entry: Entry) => {
    const current = same(entry.nav, nav);
    return (
      <button
        key={entry.label}
        type="button"
        class={`trek-btn gc-nav-item ${current ? 'trek-btn--secondary' : 'trek-btn--ghost'}`}
        aria-current={current ? 'page' : undefined}
        onClick={() => go(entry.nav)}
      >
        {t(entry.label)}
      </button>
    );
  };
  // Compact: one row of chips that scrolls sideways, so the content starts right below it.
  if (compact) {
    return (
      <nav class="gc-nav-chips" aria-label={t('app.title')}>
        {[LISTS, ...CLOSET, ...OTHER].map(link)}
      </nav>
    );
  }
  return (
    <nav class="trek-glass trek-stack" style="padding:12px;min-width:180px" aria-label={t('app.title')}>
      {link(LISTS)}
      <span class="trek-muted gc-nav-label">{t('nav.closet')}</span>
      {CLOSET.map(link)}
      {OTHER.map(link)}
    </nav>
  );
}

function Content({ nav, ctx, go }: { nav: Nav; ctx: TrekContext; go: (next: Nav) => void }) {
  if (nav.view === 'closet') {
    return (
      <ClosetView
        key={`${nav.id ?? 'own'}:${nav.target ?? ''}`}
        ctx={ctx}
        closetId={nav.id}
        targetListId={nav.target}
        onOpen={(id) => go({ view: 'closet', id })}
      />
    );
  }
  if (nav.view === 'lists') return <ListsView onOpen={(id) => go({ view: 'list', id })} />;
  if (nav.view === 'list' && nav.id) return <ListView key={nav.id} ctx={ctx} listId={nav.id} go={go} />;
  if (nav.view === 'shares') return <SharesView key={nav.id ?? ''} ctx={ctx} initialId={nav.id} />;
  if (nav.view === 'redeem') return <RedeemView go={go} />;
  return <h1 class="trek-title">{viewTitle(nav)}</h1>;
}

/**
 * Below this frame width the side menu plus the group tables do not fit (a tablet in
 * portrait or a split view reports the desktop form factor), so the page goes compact.
 */
export const COMPACT_BELOW_PX = 900;

/** Whether the element is narrower than `below`, kept current with a ResizeObserver. */
function useNarrow(ref: RefObject<HTMLElement | null>, below: number, active: boolean): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!active || !el || typeof ResizeObserver === 'undefined') return;
    // Measured before the first paint, so a narrow frame never flashes the tables. The
    // border box ignores the scrollbar, so the switch cannot flip-flop when one appears.
    const measure = () => setNarrow(el.getBoundingClientRect().width < below);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, below, active]);
  return narrow;
}

export function App() {
  const [ctx, setCtx] = useState<TrekContext | null>(null);
  const [nav, setNav] = useState<Nav>(DEFAULT_NAV);
  const scrollRef = useRef<HTMLDivElement>(null);
  // The scroll container only exists once the context arrived, so measuring starts then.
  const narrow = useNarrow(scrollRef, COMPACT_BELOW_PX, ctx !== null);
  const layoutCtx = useMemo(() => (ctx && narrow && !ctx.compact ? { ...ctx, compact: true } : ctx), [ctx, narrow]);

  useEffect(() => {
    // Edits queued before the frame was rebuilt in this app session.
    void offline.restore();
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

  if (!layoutCtx) return null;
  // The host gives a page a fixed-height frame and the design kit locks the body in
  // that case, so the page scrolls its own content (.trek-scroll applies only then).
  return (
    <div class="trek-scroll" ref={scrollRef}>
      <div
        class={layoutCtx.compact ? 'trek-cluster gc-shell gc-shell--compact' : 'trek-cluster gc-shell'}
        style="align-items:flex-start;gap:16px;padding:16px"
      >
        <Sidebar nav={nav} go={go} compact={layoutCtx.compact} />
        <main style="flex:1;min-width:0">
          <Content nav={nav} ctx={layoutCtx} go={go} />
        </main>
      </div>
      <RejectedModal />
    </div>
  );
}
