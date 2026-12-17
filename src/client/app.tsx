import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { setCurrency } from './api';
import { normalizeContext, type TrekContext } from './context';
import { setLanguage, t, type MessageKey } from './i18n';
import { offline } from './offline';
import { ClosetView } from './views/ClosetView';
import { ListsView } from './views/ListsView';
import { ListView } from './views/ListView';
import { PhoneHeader, Shell, TabBar, type MenuEntry, type Section } from './views/Navigation';
import { RejectedModal } from './views/OfflineStatus';
import { SharesView } from './views/SharesView';

export type NavView = 'lists' | 'list' | 'closet' | 'shares';
export interface Nav {
  view: NavView;
  id?: string;
  /** Closet view only: the list preselected as target for "+ from closet". */
  target?: string;
  /** Opened from Shares: the Shares tab stays marked and back leads there. */
  from?: 'shares';
}

const VIEWS: readonly NavView[] = ['lists', 'list', 'closet', 'shares'];
const DEFAULT_NAV: Nav = { view: 'lists' };

export function parseNav(value: unknown): Nav {
  const v = value as { view?: unknown; id?: unknown; target?: unknown; from?: unknown } | null;
  // Redeeming and the shared closets moved into Shares (0.3.1); a stored nav may still name them.
  if (v?.view === 'redeem' || (v?.view === 'closet' && v.id === 'shared')) return { view: 'shares' };
  if (!v || !VIEWS.includes(v.view as NavView)) return DEFAULT_NAV;
  const nav: Nav = { view: v.view as NavView };
  if (typeof v.id === 'string') nav.id = v.id;
  if (nav.view === 'closet' && typeof v.target === 'string') nav.target = v.target;
  if (v.from === 'shares') nav.from = 'shares';
  return nav;
}

function viewTitle(nav: Nav): string {
  return t(`view.${nav.view}` as MessageKey);
}

/** The section a view belongs to: its tab on the desktop, its marked entry in the phone menu. */
export function sectionOf(nav: Nav): Section {
  if (nav.view === 'shares' || nav.from === 'shares') return 'shares';
  // A closet named by id and not opened from a list is someone else's, reached from Shares.
  if (nav.view === 'closet') return nav.id && !nav.target ? 'shares' : 'closet';
  return 'lists';
}

/** Where the phone's back button leads; `null` leaves the page for the TREK dashboard. */
export function backOf(nav: Nav): Nav | null {
  if (nav.view === 'closet' && nav.target) {
    return nav.from ? { view: 'list', id: nav.target, from: nav.from } : { view: 'list', id: nav.target };
  }
  if (nav.view === 'list') return { view: nav.from ?? 'lists' };
  if (nav.view === 'closet' && nav.id) return { view: 'shares' };
  return null;
}

function Content({ nav, ctx, go }: { nav: Nav; ctx: TrekContext; go: (next: Nav) => void }) {
  if (nav.view === 'closet') {
    return (
      <ClosetView
        key={`${nav.id ?? 'own'}:${nav.target ?? ''}`}
        ctx={ctx}
        closetId={nav.id}
        targetListId={nav.target}
      />
    );
  }
  if (nav.view === 'lists') return <ListsView ctx={ctx} onOpen={(id) => go({ view: 'list', id })} />;
  if (nav.view === 'list' && nav.id) {
    // The closet opened from a shared list keeps the way back to Shares.
    const fromList = (next: Nav) => go(next.target && nav.from ? { ...next, from: nav.from } : next);
    return <ListView key={nav.id} ctx={ctx} listId={nav.id} go={fromList} />;
  }
  if (nav.view === 'shares') {
    const fromShares = (next: Nav) => go(next.view === 'shares' ? next : { ...next, from: 'shares' });
    return <SharesView key={nav.id ?? ''} ctx={ctx} initialId={nav.id} go={fromShares} />;
  }
  return <h1 class="trek-title">{viewTitle(nav)}</h1>;
}

/**
 * Below this frame width the group tables do not fit (a tablet in portrait or a split
 * view reports the desktop form factor), so the page goes compact.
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
  const frameRef = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const extras = useRef<MenuEntry[]>([]);
  // The frame only exists once the context arrived, so measuring starts then.
  const narrow = useNarrow(frameRef, COMPACT_BELOW_PX, ctx !== null);
  const layoutCtx = useMemo(() => (ctx && narrow && !ctx.compact ? { ...ctx, compact: true } : ctx), [ctx, narrow]);
  const compact = layoutCtx?.compact ?? false;
  const shell = useMemo(() => ({ compact, slot: compact ? slot : null, extras }), [compact, slot]);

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
  const section = sectionOf(nav);
  const pick = (next: Section) => go({ view: next });
  const back = () => {
    const to = backOf(nav);
    if (to) go(to);
    else trek.navigate('/dashboard');
  };
  // The host gives a page a fixed-height frame and the design kit locks the body in that
  // case, so the content scrolls on its own (.trek-scroll applies only then) below the
  // navigation, which stays in place.
  return (
    <Shell.Provider value={shell}>
      <div class={compact ? 'gc-app gc-app--compact' : 'gc-app'} ref={frameRef}>
        {compact ? (
          <PhoneHeader title={viewTitle(nav)} current={section} onBack={back} onPick={pick} slotRef={setSlot} />
        ) : (
          <TabBar current={section} onPick={pick} />
        )}
        <div class="trek-scroll gc-scroll">
          <main class="gc-main">
            <Content nav={nav} ctx={layoutCtx} go={go} />
          </main>
        </div>
        <RejectedModal />
      </div>
    </Shell.Provider>
  );
}
