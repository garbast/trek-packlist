import { useEffect, useRef, useState } from 'preact/hooks';
import { anchorBelow, type Anchor } from './anchor';

/**
 * A menu fixed to the window below its trigger. It closes on a press outside trigger and
 * menu, on Escape (focus back to the trigger), on scroll and on resize; on open the
 * current entry (or the first) takes the focus.
 */
export function usePopup() {
  const [at, setAt] = useState<Anchor | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!trigger.current?.contains(target) && !menu.current?.contains(target)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      trigger.current?.focus();
    };
    const items = menu.current;
    (items?.querySelector<HTMLElement>('[aria-current]') ?? items?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [at]);

  return {
    at,
    trigger,
    menu,
    toggle: (el: HTMLElement) => setAt(at ? null : anchorBelow(el)),
    close: () => setAt(null),
  };
}
