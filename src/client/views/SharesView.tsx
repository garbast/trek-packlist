import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { call } from '../api';
import type { TrekContext } from '../context';
import { t } from '../i18n';
import type { ClosetSummary } from '../../server/closet/closetService';
import type { ListSummary } from '../../server/lists/listService';
import { Card } from './Card';

type ResourceType = 'list' | 'closet';

interface Shares {
  outgoing: { grantId: string; resourceType: ResourceType; resourceId: string; resourceName: string; granteeName: string }[];
  incoming: { resourceType: ResourceType; resourceId: string; resourceName: string; ownerName: string }[];
}

interface Resource {
  key: string;
  type: ResourceType;
  id: string;
  label: string;
}

interface Props {
  ctx: TrekContext;
  /** Resource id (a list) to preselect, from the list view's "share" button. */
  initialId?: string;
}

const errorMessage = (err: unknown): string =>
  (err as { code?: string }).code === 'forbidden' ? t('shares.forbidden') : (err as Error).message;

export function SharesView({ ctx, initialId }: Props) {
  const [resources, setResources] = useState<Resource[]>([]);
  const [selected, setSelected] = useState('');
  const [shares, setShares] = useState<Shares | null>(null);
  const [createdFor, setCreatedFor] = useState<{ key: string; code: string; expiresAt: number } | null>(null);
  const created = createdFor?.key === selected ? createdFor : null;
  const inFlight = useRef(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const codeInput = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  const loadShares = useCallback(async () => {
    const seq = ++latest.current;
    try {
      const next = await call<Shares>('listShares', {});
      if (seq === latest.current) setShares(next);
    } catch (err) {
      if (seq === latest.current) setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [lists, closets] = await Promise.all([
          call<ListSummary[]>('myLists', {}),
          call<ClosetSummary[]>('listClosets', {}),
        ]);
        if (cancelled) return;
        const own: Resource[] = [
          ...lists.filter((l) => l.isOwn).map((l) => ({ key: `list:${l.id}`, type: 'list' as const, id: l.id, label: l.name })),
          ...closets
            .filter((c) => c.isOwn)
            .map((c) => ({ key: `closet:${c.id}`, type: 'closet' as const, id: c.id, label: t('shares.myCloset') })),
        ];
        setResources(own);
        setSelected((current) => current || own.find((r) => r.key === `list:${initialId}`)?.key || own[0]?.key || '');
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      }
    })();
    void loadShares();
    return () => {
      cancelled = true;
      latest.current++;
    };
  }, [initialId, loadShares]);

  const create = async () => {
    const resource = resources.find((r) => r.key === selected);
    if (!resource || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const code = await call<{ code: string; expiresAt: number }>('createShareCode', {
        resourceType: resource.type,
        resourceId: resource.id,
      });
      setCreatedFor({ key: resource.key, ...code });
      setCopyState('idle');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.code);
      setCopyState('copied');
    } catch {
      // The sandboxed frame may block the clipboard: leave the code selected for a manual copy.
      codeInput.current?.focus();
      codeInput.current?.select();
      setCopyState('manual');
    }
  };

  const revoke = async (grantId: string, granteeName: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const ok = await trek.confirm({
        message: t('shares.revokeConfirm', { name: granteeName }),
        confirmLabel: t('shares.revoke'),
        cancelLabel: t('common.cancel'),
        danger: true,
      });
      if (!ok) return;
      await call('revokeGrant', { grantId });
      await loadShares();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const expiry = created
    ? new Intl.DateTimeFormat(ctx.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(created.expiresAt)
    : '';
  return (
    <div class="trek-stack">
      <h1 class="trek-title">{t('view.shares')}</h1>
      {error && (
        <p class="trek-error" role="alert">
          {error}
        </p>
      )}
      <Card title={t('shares.create')} showTitle={false}>
        {resources.length === 0 ? (
          <p class="trek-muted">{t('shares.noResources')}</p>
        ) : (
          <form
            class="trek-cluster"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <select
              class="trek-input"
              aria-label={t('shares.pick')}
              value={selected}
              disabled={busy}
              onChange={(e) => {
                setSelected(e.currentTarget.value);
                setCopyState('idle');
              }}
            >
              {resources.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </select>
            <button type="submit" class="trek-btn trek-btn--primary" disabled={busy || !selected}>
              {t('shares.create')}
            </button>
          </form>
        )}
        {created && (
          <div class="trek-stack">
            <div class="trek-cluster">
              <input
                ref={codeInput}
                class="trek-input"
                style="font-family:monospace;letter-spacing:0.05em"
                aria-label={t('shares.code')}
                readOnly
                value={created.code}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button type="button" class="trek-btn trek-btn--secondary" onClick={() => void copy()}>
                {t('shares.copy')}
              </button>
            </div>
            <p class="trek-muted">{t('shares.expires', { date: expiry })}</p>
            {copyState === 'copied' && <p role="status">{t('shares.copied')}</p>}
            {copyState === 'manual' && <p role="status">{t('shares.copyManually')}</p>}
          </div>
        )}
      </Card>
      {shares ? (
        <>
          <Card title={t('shares.outgoing')}>
            {shares.outgoing.length === 0 ? (
              <p class="trek-muted">{t('shares.none')}</p>
            ) : (
              <ul class="trek-stack" style="list-style:none;margin:0;padding:0">
                {shares.outgoing.map((g) => (
                  <li key={g.grantId} class="trek-cluster">
                    <span style="flex:1">
                      {g.resourceType === 'closet' ? t('shares.myCloset') : g.resourceName}
                      <span class="trek-muted"> → </span>
                      <span>{g.granteeName}</span>
                    </span>
                    <button
                      type="button"
                      class="trek-btn trek-btn--ghost"
                      aria-label={`${t('shares.revoke')}: ${g.granteeName}`}
                      disabled={busy}
                      onClick={() => void revoke(g.grantId, g.granteeName)}
                    >
                      {t('shares.revoke')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={t('shares.incoming')}>
            {shares.incoming.length === 0 ? (
              <p class="trek-muted">{t('shares.none')}</p>
            ) : (
              <ul class="trek-stack" style="list-style:none;margin:0;padding:0">
                {shares.incoming.map((s) => (
                  <li key={`${s.resourceType}:${s.resourceId}`}>
                    {s.resourceType === 'closet' ? (
                      t('shares.closetOf', { name: s.ownerName })
                    ) : (
                      <>
                        {s.resourceName} <span class="trek-muted">{t('shares.from', { name: s.ownerName })}</span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      ) : (
        <p class="trek-muted">{t('common.loading')}</p>
      )}
    </div>
  );
}
