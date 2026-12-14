import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Nav } from '../app';
import { call } from '../api';
import type { TrekContext } from '../context';
import { money, weight } from '../format';
import { IconButton, TrashIcon } from '../icons';
import { t } from '../i18n';
import type { ListUsage } from '../../server/lists/listService';
import type { CategoryGroup, EntryView, ListView as ListViewModel, PriceTotals } from '../../shared/types';
import { ImportDialog } from './ImportDialog';
import { Card } from './Card';
import { MAX_FIELD_QUANTITY, NumberField } from './NumberField';

const MAX_DESCRIPTION = 2000;

interface Props {
  ctx: TrekContext;
  listId: string;
  go(next: Nav): void;
}

const errorMessage = (err: unknown): string =>
  (err as { code?: string }).code === 'forbidden' ? t('error.forbidden') : (err as Error).message;

function Totals({ totals, ctx }: { totals: PriceTotals; ctx: TrekContext }) {
  const lines = totals.converted ? [totals.converted] : totals.perCurrency;
  return (
    <>
      {lines.map((m) => (
        <div key={m.currency}>{money(m.cents, m.currency, ctx.format)}</div>
      ))}
    </>
  );
}

/** Line price (quantity x unit price, converted when a rate exists) so rows add up to the group sums; unit price in the tooltip. */
function LinePrice({ price, quantity, ctx }: { price: EntryView['price']; quantity: number; ctx: TrekContext }) {
  if (!price) return null;
  const shown = price.converted ?? price.original;
  const unit = money(shown.cents, shown.currency, ctx.format);
  // The server also "converts" a price already in the display currency; only another currency counts.
  const foreign = !!price.converted && price.converted.currency !== price.original.currency;
  const original = foreign ? ` (${money(price.original.cents, price.original.currency, ctx.format)})` : '';
  return (
    <span title={t('list.unitPrice', { price: `${unit}${original}` })}>
      {money(shown.cents * quantity, shown.currency, ctx.format)}
    </span>
  );
}

interface RowProps {
  entry: EntryView;
  ctx: TrekContext;
  canEdit: boolean;
  busy: boolean;
  rev: number;
  onUpdate(entry: EntryView, patch: { quantity?: number; wornQuantity?: number }): void;
  onRemove(entry: EntryView): void;
}

function EntryRow({ entry, ctx, canEdit, busy, rev, onUpdate, onRemove }: RowProps) {
  const locked = !canEdit || busy;
  return (
    <tr style={entry.archived ? 'opacity:0.6' : undefined}>
      <td>
        {entry.name}
        {entry.archived && (
          <>
            {' '}
            <span class="trek-badge">{t('closet.archived')}</span>
          </>
        )}
        {entry.owner && (
          <>
            {' '}
            <span class="trek-badge" title={t('list.ownedByOther', { name: entry.owner.name })}>
              {entry.owner.name}
            </span>
          </>
        )}
      </td>
      <td>{[entry.manufacturer, entry.product].filter(Boolean).join(' / ')}</td>
      <td>
        <NumberField
          value={entry.quantity}
          min={1}
          max={Math.max(MAX_FIELD_QUANTITY, entry.quantity)}
          label={`${t('list.quantity')}: ${entry.name}`}
          disabled={locked}
          rev={rev}
          onCommit={(quantity) => onUpdate(entry, { quantity })}
        />
      </td>
      <td>
        <NumberField
          value={entry.wornQuantity}
          min={0}
          max={entry.quantity}
          label={`${t('list.col.worn')}: ${entry.name}`}
          disabled={locked}
          rev={rev}
          onCommit={(wornQuantity) => onUpdate(entry, { wornQuantity })}
        />
      </td>
      <td class="num">{weight(entry.lineWeightCg, ctx.format)}</td>
      <td class="num">
        <LinePrice price={entry.price} quantity={entry.quantity} ctx={ctx} />
      </td>
      {canEdit && (
        <td class="center">
          <IconButton label={`${t('list.remove')}: ${entry.name}`} onClick={() => onRemove(entry)}>
            <TrashIcon />
          </IconButton>
        </td>
      )}
    </tr>
  );
}

/** One column layout for the group tables and the totals, so their values line up. */
function ListColumns({ canEdit }: { canEdit: boolean }) {
  return (
    <colgroup>
      <col class="col-name" />
      <col class="col-product" />
      <col class="col-qty" />
      <col class="col-qty" />
      <col class="col-weight" />
      <col class="col-price" />
      {canEdit && <col class="col-actions" />}
    </colgroup>
  );
}

/** A totals line: the label spans the name to worn columns, the value sits in the weight or price column. */
function TotalsRow({ label, weightText, price, canEdit }: {
  label: string;
  weightText?: string;
  price?: ComponentChildren;
  canEdit: boolean;
}) {
  return (
    <tr>
      <td colSpan={4}>{label}</td>
      <td class="num">{weightText}</td>
      <td class="num">{price}</td>
      {canEdit && <td />}
    </tr>
  );
}

function Group({ group, ctx, canEdit, busy, rev, onUpdate, onRemove }: Omit<RowProps, 'entry'> & { group: CategoryGroup }) {
  return (
    <Card title={group.name ?? t('list.uncategorized')}>
      <div class="gc-table-wrap">
        <table class="trek-table gc-table gc-table--list">
          {/* Same columns in every group, so they line up from group to group. */}
          <ListColumns canEdit={canEdit} />
          <thead>
            <tr>
              <th scope="col">{t('list.col.name')}</th>
              <th scope="col">{t('closet.col.product')}</th>
              <th scope="col">{t('list.col.quantity')}</th>
              <th scope="col">{t('list.col.worn')}</th>
              <th scope="col" class="num">{t('list.col.weight')}</th>
              <th scope="col" class="num">{t('list.col.price')}</th>
              {canEdit && (
                <th scope="col" class="center">
                  {t('list.col.actions')}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {group.entries.map((entry) => (
              <EntryRow
                key={entry.itemId}
                entry={entry}
                ctx={ctx}
                canEdit={canEdit}
                busy={busy}
                rev={rev}
                onUpdate={onUpdate}
                onRemove={onRemove}
              />
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4} />
              <td class="num">{weight(group.weightCg, ctx.format)}</td>
              <td class="num">
                <Totals totals={group.price} ctx={ctx} />
              </td>
              {canEdit && <td />}
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

export function ListView({ ctx, listId, go }: Props) {
  const [view, setView] = useState<ListViewModel | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(0);
  const latest = useRef(0);
  const serverName = useRef<string | null>(null);
  const serverDescription = useRef<string | null>(null);

  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const next = await call<ListViewModel>('getListView', { listId });
      if (request !== latest.current) return;
      setView(next);
      setRev((r) => r + 1);
      // Drafts survive reloads; they only follow the server when the server value itself changed.
      if (next.name !== serverName.current) {
        serverName.current = next.name;
        setName(next.name);
      }
      if (next.description !== serverDescription.current) {
        serverDescription.current = next.description;
        setDescription(next.description);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [listId]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      await load();
      setBusy(false);
    }
  };

  const update = (entry: EntryView, patch: { quantity?: number; wornQuantity?: number }) =>
    run(() => call('updateEntry', { listId, itemId: entry.itemId, ...patch }));
  const remove = (entry: EntryView) => run(() => call('removeEntry', { listId, itemId: entry.itemId }));

  const rename = () => {
    const next = name.trim();
    if (view && next && next !== view.name) void run(() => call('updateList', { id: listId, name: next }));
  };

  const saveDescription = () => {
    if (view && description !== view.description) {
      void run(() => call('updateList', { id: listId, description }));
    }
  };

  const deleteList = async () => {
    if (!view) return;
    setError('');
    try {
      const usage = await call<ListUsage>('listUsage', { listId });
      const lines = [t('list.deleteMessage', { name: view.name })];
      if (usage.visibleTrips.length > 0) {
        lines.push(t('list.deleteTrips'));
        for (const trip of usage.visibleTrips) {
          lines.push(`- ${t('list.deleteTripLine', { title: trip.title, members: trip.members.join(', ') })}`);
        }
      }
      if (usage.otherTripCount > 0) lines.push(t('list.deleteOthers', { count: usage.otherTripCount }));
      const ok = await trek.confirm({
        message: lines.join('\n'),
        confirmLabel: t('common.delete'),
        cancelLabel: t('common.cancel'),
        danger: true,
      });
      if (!ok) return;
      await call('deleteList', { listId });
      go({ view: 'lists' });
    } catch (err) {
      setError((err as { code?: string }).code === 'forbidden' ? t('list.deleteForbidden') : errorMessage(err));
    }
  };

  if (!view) {
    return error ? (
      <p class="trek-error" role="alert">
        {error}
      </p>
    ) : (
      <p class="trek-muted">{t('common.loading')}</p>
    );
  }

  const { canEdit, isOwner, totals } = view;
  // A list grantee adds from the list owner's closet; the owner (or a grantee whose owner has no closet yet) from their own.
  const closetNav: Nav =
    !isOwner && view.ownerClosetId
      ? { view: 'closet', id: view.ownerClosetId, target: listId }
      : { view: 'closet', target: listId };
  const shareState = isOwner
    ? t('list.owned')
    : t(canEdit ? 'list.sharedEdit' : 'list.sharedRead', { name: view.ownerName });

  return (
    <div class="trek-stack">
      <header class="trek-stack">
        <h1 class="trek-title">{view.name}</h1>
        <p class="trek-muted">{shareState}</p>
        {!canEdit && view.description && <p>{view.description}</p>}
        <div class="trek-cluster">
          {canEdit && (
            <button
              type="button"
              class="trek-btn trek-btn--primary"
              onClick={() => go(closetNav)}
            >
              {t('list.fromCloset')}
            </button>
          )}
          {isOwner && (
            <button type="button" class="trek-btn trek-btn--secondary" onClick={() => go({ view: 'shares', id: listId })}>
              {t('list.share')}
            </button>
          )}
          {canEdit && (
            <button type="button" class="trek-btn trek-btn--secondary" onClick={() => setImporting(!importing)}>
              {t('list.import')}
            </button>
          )}
          {isOwner && (
            <button type="button" class="trek-btn trek-btn--ghost" onClick={() => void deleteList()}>
              {t('list.delete')}
            </button>
          )}
        </div>
        {canEdit && (
          <div class="trek-cluster">
            <input
              class="trek-input"
              aria-label={t('list.rename')}
              maxLength={200}
              value={name}
              onInput={(e) => setName(e.currentTarget.value)}
              onKeyDown={(e) => e.key === 'Enter' && rename()}
            />
            <button type="button" class="trek-btn trek-btn--ghost" disabled={busy} onClick={rename}>
              {t('list.rename')}
            </button>
          </div>
        )}
        {canEdit && (
          <div class="trek-cluster">
            <textarea
              class="trek-input"
              rows={2}
              aria-label={t('list.description')}
              maxLength={MAX_DESCRIPTION}
              value={description}
              onInput={(e) => setDescription(e.currentTarget.value)}
            />
            <button type="button" class="trek-btn trek-btn--ghost" disabled={busy} onClick={saveDescription}>
              {t('list.saveDescription')}
            </button>
          </div>
        )}
      </header>

      {error && (
        <p class="trek-error" role="alert">
          {error}
        </p>
      )}

      {importing && <ImportDialog ctx={ctx} target={{ kind: 'list', listId }} onDone={() => void load()} />}

      {view.groups.length === 0 && <p class="trek-muted">{t('list.empty')}</p>}
      {view.groups.map((group) => (
        <Group
          key={group.name ?? ''}
          group={group}
          ctx={ctx}
          canEdit={canEdit}
          busy={busy}
          rev={rev}
          onUpdate={update}
          onRemove={remove}
        />
      ))}

      <footer class="trek-glass gc-totals" style="padding:12px" data-testid="list-totals">
        <div class="gc-table-wrap">
          <table class="trek-table gc-table gc-table--list">
            <ListColumns canEdit={canEdit} />
            <tbody>
              <TotalsRow label={t('list.total')} weightText={weight(totals.weightCg, ctx.format)} canEdit={canEdit} />
              <TotalsRow label={t('list.wornWeight')} weightText={weight(totals.wornCg, ctx.format)} canEdit={canEdit} />
              <TotalsRow label={t('list.packWeight')} weightText={weight(totals.packCg, ctx.format)} canEdit={canEdit} />
              <TotalsRow
                label={t('list.totalPrice')}
                price={<Totals totals={totals.price} ctx={ctx} />}
                canEdit={canEdit}
              />
            </tbody>
          </table>
        </div>
      </footer>
    </div>
  );
}
