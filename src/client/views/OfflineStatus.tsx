import { t } from '../i18n';
import { offline, useOffline } from '../offline';
import { Modal } from './Modal';

/** The connection line for a view's docked bar: offline, waiting changes, saving or a hint. */
export function OfflineStatus() {
  const state = useOffline();
  let text = '';
  if (state.hint) text = state.hint;
  else if (state.connection === 'flushing') text = t('offline.saving');
  else if (state.connection === 'offline') {
    text = state.pending > 0 ? t('offline.waiting', { count: state.pending }) : t('offline.offline');
    if (!state.persisted) text += ` (${t('offline.notPersisted')})`;
  }
  if (!text) return null;
  return (
    <span class="trek-muted gc-offline-status" role="status">
      {text}
    </span>
  );
}

/** Every change the server refused after a flush, listed together and dismissed as a whole. */
export function RejectedModal() {
  const { rejected } = useOffline();
  if (rejected.length === 0) return null;
  const close = () => offline.dismissRejected();
  return (
    <Modal title={t('offline.rejectedTitle')} onClose={close}>
      <ul class="gc-rejected">
        {rejected.map((label, index) => (
          <li key={index}>{label}</li>
        ))}
      </ul>
      <div class="trek-cluster" style="justify-content:flex-end">
        <button type="button" class="trek-btn" onClick={close}>
          {t('offline.rejectedOk')}
        </button>
      </div>
    </Modal>
  );
}

export interface OnlineOnlyProps {
  'aria-disabled'?: 'true';
  class?: string;
  title?: string;
  onClick(e: Event): void;
}

/**
 * Guards a control that needs the server: offline it stays in place, marked disabled, and a
 * tap shows "Needs a connection" in the status line instead of acting. `cls` is the control's
 * own class, kept in both states.
 */
export function useOnlineOnly(): (action?: (e: Event) => void, cls?: string) => OnlineOnlyProps {
  const { connection } = useOffline();
  return (action, cls) => {
    if (connection !== 'offline') return { class: cls, onClick: (e) => action?.(e) };
    return {
      'aria-disabled': 'true',
      class: cls ? `${cls} gc-offline-disabled` : 'gc-offline-disabled',
      title: t('offline.needsConnection'),
      onClick: (e) => {
        e.preventDefault();
        offline.showHint(t('offline.needsConnection'));
      },
    };
  };
}
