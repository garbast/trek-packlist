import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Nav } from '../app';
import { call } from '../api';
import type { TrekContext } from '../context';
import { TicketIcon } from '../icons';
import { t } from '../i18n';
import type { ClosetSummary } from '../../server/closet/closetService';
import type { ListSummary } from '../../server/lists/listService';
import { ClosetGrantCard, ListCard, ListCards, SharedClosetCard } from './ListCards';
import { Modal } from './Modal';
import { ViewHeader } from './Navigation';
import { RedeemDialog } from './RedeemDialog';

type ResourceType = 'list' | 'closet';

interface Grant {
  grantId: string;
  resourceType: ResourceType;
  resourceId: string;
  resourceName: string;
  granteeName: string;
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
  go(next: Nav): void;
}

const errorMessage = (err: unknown): string =>
  (err as { code?: string }).code === 'forbidden' ? t('shares.forbidden') : (err as Error).message;


/** Copies the selected text of a field; false where the frame may not write the clipboard. */
function execCopy(): boolean {
  try {
    return document.execCommand?.('copy') ?? false;
  } catch {
    return false;
  }
}

function ownResources(lists: ListSummary[] | null, closets: ClosetSummary[] | null) {
  const ownCloset: Resource[] = (closets ?? [])
    .filter((c) => c.isOwn)
    .map((c) => ({ key: `closet:${c.id}`, type: 'closet', id: c.id, label: t('shares.myCloset') }));
  const ownLists: Resource[] = (lists ?? [])
    .filter((l) => l.isOwn)
    .map((l) => ({ key: `list:${l.id}`, type: 'list', id: l.id, label: l.name }));
  return { ownCloset, ownLists };
}

export function SharesView({ ctx, initialId, go }: Props) {
  const [lists, setLists] = useState<ListSummary[] | null>(null);
  const [closets, setClosets] = useState<ClosetSummary[] | null>(null);
  const [selected, setSelected] = useState('');
  const [outgoing, setOutgoing] = useState<Grant[] | null>(null);
  const [createdFor, setCreatedFor] = useState<{ key: string; code: string; expiresAt: number } | null>(null);
  const created = createdFor?.key === selected ? createdFor : null;
  const inFlight = useRef(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The list view's "share" button arrives with the list preselected: straight to the code.
  const [creating, setCreating] = useState(initialId !== undefined);
  const [redeeming, setRedeeming] = useState(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  const loadShares = useCallback(async () => {
    const seq = ++latest.current;
    try {
      const next = await call<{ outgoing: Grant[] }>('listShares', {});
      if (seq === latest.current) setOutgoing(next.outgoing);
    } catch (err) {
      if (seq === latest.current) setError(errorMessage(err));
    }
  }, []);

  const loadLists = useCallback(async () => setLists(await call<ListSummary[]>('myLists', { totals: true })), []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [nextLists, nextClosets] = await Promise.all([
          call<ListSummary[]>('myLists', { totals: true }),
          call<ClosetSummary[]>('listClosets', { totals: true }),
        ]);
        if (cancelled) return;
        setLists(nextLists);
        setClosets(nextClosets);
        // The list from the list view's "share" button, else the first resource.
        const { ownCloset, ownLists } = ownResources(nextLists, nextClosets);
        const all = [...ownCloset, ...ownLists];
        setSelected((current) => current || (all.find((r) => r.key === `list:${initialId}`) ?? all[0])?.key || '');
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

  const { ownCloset, ownLists } = ownResources(lists, closets);
  const resources = [...ownCloset, ...ownLists];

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

  // The frame has no clipboard-write permission, so the async Clipboard API is refused there;
  // copying the selected field still works. With neither, the code stays selected for Ctrl+C.
  const copy = async () => {
    if (!created) return;
    codeInput.current?.focus();
    codeInput.current?.select();
    if (execCopy()) {
      setCopyState('copied');
      return;
    }
    try {
      await navigator.clipboard.writeText(created.code);
      setCopyState('copied');
    } catch {
      setCopyState('manual');
    }
  };

  const closeCreate = () => {
    setCreating(false);
    setCreatedFor(null);
    setCopyState('idle');
    setError('');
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

  /** Drops a share given to me, after asking; then the page shows what is left. */
  const leave = async (resourceType: ResourceType, resourceId: string, message: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const ok = await trek.confirm({
        message,
        confirmLabel: t('shares.leave'),
        cancelLabel: t('common.cancel'),
        danger: true,
      });
      if (!ok) return;
      await call('leaveShare', { resourceType, resourceId });
      const [nextLists, nextClosets] = await Promise.all([
        call<ListSummary[]>('myLists', { totals: true }),
        call<ClosetSummary[]>('listClosets', { totals: true }),
      ]);
      setLists(nextLists);
      setClosets(nextClosets);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const duplicate = async (id: string) => {
    setError('');
    try {
      await call('duplicateList', { id });
      trek.notify('success', t('lists.duplicated'));
      await loadLists();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const expiry = created
    ? new Intl.DateTimeFormat(ctx.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(created.expiresAt)
    : '';
  const closetGrants = outgoing?.filter((g) => g.resourceType === 'closet') ?? [];
  const listGrants = outgoing?.filter((g) => g.resourceType === 'list') ?? [];
  const sharedClosets = closets?.filter((c) => !c.isOwn) ?? [];
  const sharedLists = lists?.filter((l) => !l.isOwn) ?? [];
  const loading = lists === null || closets === null || outgoing === null;
  // A shared list is one of the own lists, with its totals; the grant alone names it.
  const ownList = (g: Grant): ListSummary =>
    lists?.find((l) => l.id === g.resourceId) ?? {
      id: g.resourceId,
      name: g.resourceName,
      ownerId: 0,
      ownerName: '',
      isOwn: true,
      entryCount: 0,
    };

  return (
    <div class="trek-stack">
      <ViewHeader
        title={t('view.shares')}
        secondary={{ label: t('redeem.title'), icon: TicketIcon, onClick: () => setRedeeming(true) }}
        action={{
          label: t('shares.new'),
          onClick: () => {
            setError('');
            setCreating(true);
          },
        }}
      />
      {error && !creating && (
        <p class="trek-error" role="alert">
          {error}
        </p>
      )}
      {creating && (
        <Modal title={t('shares.newTitle')} onClose={closeCreate}>
          {error && (
            <p class="trek-error" role="alert">
              {error}
            </p>
          )}
          {loading ? (
            <p class="trek-muted">{t('common.loading')}</p>
          ) : resources.length === 0 ? (
            <p class="trek-muted">{t('shares.noResources')}</p>
          ) : (
            <form
              class="trek-cluster"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              {/* The design kit's dropdown drops <optgroup> labels, so the group names are
                  disabled options of their own. */}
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
                {ownCloset.length > 0 && (
                  <option value="group:closet" disabled>
                    {t('shares.group.closet')}
                  </option>
                )}
                {ownCloset.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
                {ownLists.length > 0 && (
                  <option value="group:lists" disabled>
                    {t('shares.group.lists')}
                  </option>
                )}
                {ownLists.map((r) => (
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
        </Modal>
      )}
      {redeeming && <RedeemDialog go={go} onClose={() => setRedeeming(false)} />}
      {closetGrants.length > 0 && (
        <section class="trek-stack" aria-label={t('shares.closetByMe')}>
          <h3 class="trek-subtitle gc-section-title">{t('shares.closetByMe')}</h3>
          <ul class="gc-list-cards">
            {closetGrants.map((g) => (
              <li key={g.grantId}>
                <ClosetGrantCard
                  granteeName={g.granteeName}
                  busy={busy}
                  onOpen={() => go({ view: 'closet' })}
                  onRevoke={() => void revoke(g.grantId, g.granteeName)}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      {sharedClosets.length > 0 && (
        <section class="trek-stack" aria-label={t('shares.closetsWithMe')}>
          <h3 class="trek-subtitle gc-section-title">{t('shares.closetsWithMe')}</h3>
          <ul class="gc-list-cards">
            {sharedClosets.map((c) => (
              <li key={c.id}>
                <SharedClosetCard
                  closet={c}
                  ctx={ctx}
                  onOpen={() => go({ view: 'closet', id: c.id })}
                  onLeave={() => void leave('closet', c.id, t('shares.leaveCloset', { owner: c.ownerName }))}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      {listGrants.length > 0 && (
        <section class="trek-stack" aria-label={t('shares.listsByMe')}>
          <h3 class="trek-subtitle gc-section-title">{t('shares.listsByMe')}</h3>
          <ul class="gc-list-cards">
            {listGrants.map((g) => (
              <li key={g.grantId}>
                <ListCard
                  list={ownList(g)}
                  ctx={ctx}
                  onOpen={(id) => go({ view: 'list', id })}
                  grant={{ granteeName: g.granteeName, busy, onRevoke: () => void revoke(g.grantId, g.granteeName) }}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      {sharedLists.length > 0 && (
        // The lists are cards of their own, so no card around them, only the heading.
        <section class="trek-stack" aria-label={t('shares.listsWithMe')}>
          <h3 class="trek-subtitle gc-section-title">{t('shares.listsWithMe')}</h3>
          <ListCards
            lists={sharedLists}
            ctx={ctx}
            onOpen={(id) => go({ view: 'list', id })}
            onDuplicate={(id) => void duplicate(id)}
            onLeave={(l) => void leave('list', l.id, t('shares.leaveList', { name: l.name, owner: l.ownerName }))}
          />
        </section>
      )}
    </div>
  );
}
