import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef } from 'preact/hooks';
import { CloseIcon, IconButton } from '../icons';
import { t } from '../i18n';

/**
 * A modal dialog over the plugin frame. Escape, the close button and a click on the
 * backdrop close it; focus moves into it on open and back to the opener on close.
 */
export function Modal({ title, onClose, children }: { title: string; onClose(): void; children: ComponentChildren }) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    // No scroll: on a phone the panel slides in from below, and scrolling to it mid-animation
    // would leave its top above the frame once it lands.
    const first = panel.current?.querySelector<HTMLElement>('input, select, textarea') ?? panel.current;
    first?.focus({ preventScroll: true });
    return () => opener?.focus?.();
  }, []);

  return (
    <div
      class="gc-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        class="trek-glass trek-stack trek-modal-enter gc-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <div class="trek-cluster gc-modal-head">
          <h2 id={titleId} class="trek-subtitle" style="flex:1;margin:0">
            {title}
          </h2>
          <IconButton label={t('common.close')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </div>
        {children}
      </div>
    </div>
  );
}
