import { createContext, type ComponentChildren, type FunctionComponent } from 'preact';
import { createPortal } from 'preact/compat';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { anchorBelow, type Anchor } from '../anchor';
import { BackIcon, BackpackIcon, MoreIcon, PlusIcon, ShareIcon, WardrobeIcon } from '../icons';
import { t, type MessageKey } from '../i18n';
import { useOnlineOnly } from './OfflineStatus';

export type Section = 'lists' | 'closet' | 'shares';

interface Tab {
  id: Section;
  label: MessageKey;
  icon: FunctionComponent;
}

const TABS: readonly Tab[] = [
  { id: 'lists', label: 'nav.lists', icon: BackpackIcon },
  { id: 'closet', label: 'nav.myCloset', icon: WardrobeIcon },
  { id: 'shares', label: 'nav.shares', icon: ShareIcon },
];

/** Desktop: the sections as a centred tab bar, like the tabs of a trip. */
export function TabBar({ current, onPick }: { current: Section; onPick(section: Section): void }) {
  return (
    <nav class="gc-tabbar" aria-label={t('app.title')}>
      <div class="gc-tabs">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            class="gc-tab"
            aria-current={id === current ? 'page' : undefined}
            onClick={() => onPick(id)}
          >
            <Icon />
            {t(label)}
          </button>
        ))}
      </div>
    </nav>
  );
}

/** The layout the views render their header into: compact or not, and the phone header's slot. */
export const Shell = createContext<{ compact: boolean; slot: HTMLElement | null }>({ compact: false, slot: null });

/**
 * Phone: back on the left, the view's title and action (rendered into the slot by its
 * ViewHeader), and the sections behind "⋯" on the right. The host keeps its own bottom
 * bar here, so ours sits on top. Until a view fills the slot, the fallback title shows.
 */
export function PhoneHeader({
  title,
  current,
  onBack,
  onPick,
  slotRef,
}: {
  title: string;
  current: Section;
  onBack(): void;
  onPick(section: Section): void;
  slotRef(el: HTMLElement | null): void;
}) {
  return (
    <header class="gc-phone-head">
      <button type="button" class="trek-btn trek-btn--secondary gc-round-btn" aria-label={t('nav.back')} title={t('nav.back')} onClick={onBack}>
        <BackIcon />
      </button>
      <div class="gc-phone-slot" ref={slotRef} />
      <h1 class="gc-phone-title gc-phone-fallback">{title}</h1>
      <SectionMenu current={current} onPick={onPick} />
    </header>
  );
}

export interface ViewAction {
  /** Button text on the desktop, accessible name of the phone's "+". */
  label: string;
  onClick(): void;
}

/** A second action beside the "+": its icon stands alone on a phone. */
export interface SecondaryAction extends ViewAction {
  icon: FunctionComponent;
}

/**
 * A view's title and primary action. Desktop: a card with the title on the left and the
 * action on the right. Phone: both go into the header row, the action as a round "+".
 * `children` (status, totals) stay in the view: in the card, or in a bar of their own.
 */
export function ViewHeader({
  title,
  action,
  secondary,
  sticky = false,
  children,
}: {
  title: string;
  action?: ViewAction;
  secondary?: SecondaryAction;
  /** Docks at the top while the view scrolls. */
  sticky?: boolean;
  children?: ComponentChildren;
}) {
  const { compact, slot } = useContext(Shell);
  const onlineOnly = useOnlineOnly();
  if (compact) {
    return (
      <>
        {slot &&
          createPortal(
            <>
              <h1 class="gc-phone-title">{title}</h1>
              {secondary && (
                <button type="button" aria-label={secondary.label} {...onlineOnly(secondary.onClick, 'trek-btn trek-btn--secondary gc-round-btn')}>
                  <secondary.icon />
                </button>
              )}
              {action && (
                <button type="button" aria-label={action.label} {...onlineOnly(action.onClick, 'trek-btn trek-btn--primary gc-round-btn')}>
                  <PlusIcon />
                </button>
              )}
            </>,
            slot,
          )}
        {children && <div class={sticky ? 'trek-cluster gc-progress' : 'trek-cluster'}>{children}</div>}
      </>
    );
  }
  return (
    <div class={sticky ? 'trek-glass gc-view-head gc-view-head--sticky' : 'trek-glass gc-view-head'}>
      <h1 class="gc-view-title">{title}</h1>
      {children}
      {secondary && (
        <button type="button" {...onlineOnly(secondary.onClick, 'trek-btn trek-btn--secondary gc-view-action')}>
          <secondary.icon />
          {secondary.label}
        </button>
      )}
      {action && (
        <button type="button" aria-label={action.label} {...onlineOnly(action.onClick, 'trek-btn trek-btn--primary gc-view-action')}>
          <PlusIcon />
          {action.label.replace(/^\+\s*/, '')}
        </button>
      )}
    </div>
  );
}

function SectionMenu({ current, onPick }: { current: Section; onPick(section: Section): void }) {
  const [at, setAt] = useState<Anchor | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!button.current?.contains(target) && !menu.current?.contains(target)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      button.current?.focus();
    };
    menu.current?.querySelector<HTMLElement>('[aria-current]')?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [at]);

  return (
    <>
      <button
        ref={button}
        type="button"
        class="trek-btn trek-btn--secondary gc-round-btn"
        aria-label={t('nav.menu')}
        title={t('nav.menu')}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => setAt(at ? null : anchorBelow(e.currentTarget))}
      >
        <MoreIcon />
      </button>
      {at &&
        createPortal(
          <div ref={menu} role="menu" aria-label={t('nav.menu')} class="trek-glass gc-menu" style={{ position: 'fixed', ...at }}>
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="menuitem"
                class="trek-btn trek-btn--ghost gc-menu-item"
                aria-current={id === current ? 'page' : undefined}
                onClick={() => {
                  setAt(null);
                  onPick(id);
                }}
              >
                <Icon />
                {t(label)}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
