import type { ComponentChildren, FunctionComponent } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { anchorBelow, type Anchor } from '../anchor';
import { BackIcon, BackpackIcon, ListIcon, MoreIcon, ShareIcon } from '../icons';
import { t, type MessageKey } from '../i18n';

export type Section = 'lists' | 'closet' | 'shares';

interface Tab {
  id: Section;
  label: MessageKey;
  icon: FunctionComponent;
}

const TABS: readonly Tab[] = [
  { id: 'lists', label: 'nav.lists', icon: ListIcon },
  { id: 'closet', label: 'nav.myCloset', icon: BackpackIcon },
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

/**
 * Phone: back on the left, the view title, room for the view's action, and the sections
 * behind "⋯" on the right. The host keeps its own bottom bar here, so ours sits on top.
 */
export function PhoneHeader({
  title,
  current,
  onBack,
  onPick,
  action,
}: {
  title: string;
  current: Section;
  onBack(): void;
  onPick(section: Section): void;
  action?: ComponentChildren;
}) {
  return (
    <header class="gc-phone-head">
      <button type="button" class="trek-btn trek-btn--secondary gc-round-btn" aria-label={t('nav.back')} title={t('nav.back')} onClick={onBack}>
        <BackIcon />
      </button>
      <h1 class="gc-phone-title">{title}</h1>
      {action}
      <SectionMenu current={current} onPick={onPick} />
    </header>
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
