import { useRef, useState } from 'preact/hooks';
import type { Nav } from '../app';
import { call } from '../api';
import { t } from '../i18n';
import { Modal } from './Modal';

interface Props {
  go(next: Nav): void;
  onClose(): void;
}

/** Redeems a share code in a modal; on success it closes and opens what the code shares. */
export function RedeemDialog({ go, onClose }: Props) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState('');

  const submit = async () => {
    const trimmed = code.trim();
    if (!trimmed || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const shared = await call<{ resourceType: 'list' | 'closet'; resourceId: string }>('redeemCode', { code: trimmed });
      trek.notify('success', t('redeem.success'));
      onClose();
      go({ view: shared.resourceType, id: shared.resourceId });
    } catch (err) {
      // The server reports every redeem failure as bad_request, without revealing which.
      setError((err as { code?: string }).code === 'bad_request' ? t('redeem.invalid') : (err as Error).message);
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal title={t('redeem.title')} onClose={onClose}>
      <form
        class="trek-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input
          class="trek-input"
          style="font-family:monospace"
          aria-label={t('redeem.code')}
          autocomplete="off"
          maxLength={100}
          value={code}
          onInput={(e) => setCode(e.currentTarget.value)}
        />
        {error && (
          <p class="trek-error" role="alert">
            {error}
          </p>
        )}
        <div class="trek-cluster">
          <button type="submit" class="trek-btn trek-btn--primary" disabled={busy || !code.trim()}>
            {t('redeem.submit')}
          </button>
          <button type="button" class="trek-btn trek-btn--ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
