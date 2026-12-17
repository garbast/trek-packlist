import { createContext, type ComponentChildren, type FunctionComponent } from 'preact';
import { createPortal } from 'preact/compat';
import { useContext, useEffect, useRef } from 'preact/hooks';
import { usePopup } from '../popup';
import { BackIcon, BackpackIcon, CheckIcon, MoreIcon, PlusIcon, ShareIcon, WardrobeIcon } from '../icons';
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

/** An entry of a view's action menu. */
export interface MenuEntry {
  label: string;
  icon: FunctionComponent;
  onClick(): void;
  danger?: boolean;
  /** Needs the server: blocked with a hint while offline. */
  online?: boolean;
  /** A toggle: shown with its state, announced as a checkbox entry. */
  checked?: boolean;
}

/**
 * The layout the views render their header into: compact or not, the phone header's slot,
 * and the current view's menu entries, which the phone shows in the header's "⋯". A plain
 * holder, written while the view renders, so passing them up costs no extra render.
 */
export interface ShellValue {
  compact: boolean;
  slot: HTMLElement | null;
  extras: { current: MenuEntry[] };
}

export const Shell = createContext<ShellValue>({ compact: false, slot: null, extras: { current: [] } });

/** The entries of a menu; picking one closes the menu first. */
function MenuEntries({ entries, close }: { entries: MenuEntry[]; close(): void }) {
  const onlineOnly = useOnlineOnly();
  return (
    <>
      {entries.map((entry) => {
        const pick = () => {
          close();
          entry.onClick();
        };
        const cls = `trek-btn trek-btn--ghost gc-menu-item${entry.danger ? ' gc-menu-item--danger' : ''}`;
        const props = entry.online ? onlineOnly(pick, cls) : { class: cls, onClick: pick };
        return (
          <button
            key={entry.label}
            type="button"
            role={entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={entry.checked}
            {...props}
          >
            <entry.icon />
            {entry.label}
            {entry.checked && <CheckIcon />}
          </button>
        );
      })}
    </>
  );
}

/** Desktop: the view's menu behind a "⋯" in its header card. */
function HeadMenu({ entries }: { entries: MenuEntry[] }) {
  const { at, trigger, menu, toggle, close } = usePopup();
  return (
    <>
      <button
        ref={trigger}
        type="button"
        class="trek-btn trek-btn--ghost gc-icon-btn gc-head-more"
        aria-label={t('nav.more')}
        title={t('nav.more')}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => toggle(e.currentTarget)}
      >
        <MoreIcon />
      </button>
      {at &&
        // In the body: the header card's backdrop-filter would make it the frame of a fixed menu.
        createPortal(
          <div ref={menu} role="menu" aria-label={t('nav.more')} class="trek-glass gc-menu" style={{ position: 'fixed', ...at }}>
            <MenuEntries entries={entries} close={close} />
          </div>,
          document.body,
        )}
    </>
  );
}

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
  menu = [],
  sticky = false,
  children,
}: {
  title: string;
  action?: ViewAction;
  secondary?: SecondaryAction;
  /** Further actions: behind "⋯" in the card on the desktop, in the header's "⋯" on a phone. */
  menu?: MenuEntry[];
  /** Docks at the top while the view scrolls. */
  sticky?: boolean;
  children?: ComponentChildren;
}) {
  const { compact, slot, extras } = useContext(Shell);
  const onlineOnly = useOnlineOnly();
  // On a phone the second action joins the menu: the header row has room for one round button.
  const entries = compact && secondary ? [{ ...secondary, online: true }, ...menu] : menu;
  const mine = useRef<MenuEntry[]>([]);
  mine.current = compact ? entries : [];
  if (compact) extras.current = mine.current;
  // A view replaced by the next one runs this after the next one wrote its entries.
  useEffect(
    () => () => {
      if (extras.current === mine.current) extras.current = [];
    },
    [extras],
  );
  if (compact) {
    return (
      <>
        {slot &&
          createPortal(
            <>
              <h1 class="gc-phone-title">{title}</h1>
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
      {menu.length > 0 && <HeadMenu entries={menu} />}
    </div>
  );
}

function SectionMenu({ current, onPick }: { current: Section; onPick(section: Section): void }) {
  const { at, trigger, menu, toggle, close } = usePopup();
  // Read when the menu opens: the view wrote its entries while it rendered.
  const extras = useContext(Shell).extras.current;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        class="trek-btn trek-btn--secondary gc-round-btn"
        aria-label={t('nav.menu')}
        title={t('nav.menu')}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => toggle(e.currentTarget)}
      >
        <MoreIcon />
      </button>
      {at &&
        createPortal(
          <div ref={menu} role="menu" aria-label={t('nav.menu')} class="trek-glass gc-menu" style={{ position: 'fixed', ...at }}>
            {extras.length > 0 && (
              <>
                <MenuEntries entries={extras} close={close} />
                <hr class="gc-menu-sep" />
              </>
            )}
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="menuitem"
                class="trek-btn trek-btn--ghost gc-menu-item"
                aria-current={id === current ? 'page' : undefined}
                onClick={() => {
                  close();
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
