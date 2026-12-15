import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Nav } from '../app';
import { call, isOffline } from '../api';
import type { TrekContext } from '../context';
import { money, weight } from '../format';
import { IconButton, TrashIcon } from '../icons';
import { useCollapsed } from '../collapsed';
import { t } from '../i18n';
import { applyEntryPatches, entryKey, type EntryPatch } from '../listPatch';
import { offline, useOffline } from '../offline';
import type { ListUsage } from '../../server/lists/listService';
import type { CategoryGroup, EntryView, ListView as ListViewModel, Money, PriceTotals } from '../../shared/types';
import { ImportDialog } from './ImportDialog';
import { CollapsibleCard } from './Card';
import { MAX_FIELD_QUANTITY, NumberField } from './NumberField';
import { OfflineStatus, useOnlineOnly } from './OfflineStatus';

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

type EntryPrice = NonNullable<EntryView['price']>;

/** The price as shown, and whether it was converted from another currency. */
function shownPrice(price: EntryPrice): { shown: Money; foreign: boolean } {
  // The server also "converts" a price already in the display currency; only another currency counts.
  const foreign = !!price.converted && price.converted.currency !== price.original.currency;
  return { shown: price.converted ?? price.original, foreign };
}

/** "€100.00", or "€100.00 (CHF 100.00)" with the original price when it came from another currency. */
function unitPriceText(price: EntryPrice, ctx: TrekContext): string {
  const { shown, foreign } = shownPrice(price);
  const unit = money(shown.cents, shown.currency, ctx.format);
  return foreign ? `${unit} (${money(price.original.cents, price.original.currency, ctx.format)})` : unit;
}

/** Line price (quantity x unit price, converted when a rate exists) so rows add up to the group sums; unit price in the tooltip. */
function LinePrice({ price, quantity, ctx }: { price: EntryView['price']; quantity: number; ctx: TrekContext }) {
  if (!price) return null;
  const { shown } = shownPrice(price);
  return (
    <span title={t('list.unitPrice', { price: unitPriceText(price, ctx) })}>
      {money(shown.cents * quantity, shown.currency, ctx.format)}
    </span>
  );
}

/**
 * Compact layout: "2 × €100.00" when the line price hides a unit price (or a foreign one),
 * since a phone has no hover for the tooltip; "2×" otherwise.
 */
function quantityText(entry: EntryView, ctx: TrekContext): string {
  const { price, quantity } = entry;
  if (!price || (quantity === 1 && !shownPrice(price).foreign)) return t('list.quantityCount', { quantity });
  return t('list.quantityPrice', { quantity, price: unitPriceText(price, ctx) });
}

interface RowProps {
  entry: EntryView;
  ctx: TrekContext;
  canEdit: boolean;
  rev: number;
  onUpdate(entry: EntryView, patch: { quantity?: number; wornQuantity?: number }): void;
  onRemove(entry: EntryView): void;
}

function EntryRow({ entry, ctx, canEdit, rev, onUpdate, onRemove }: RowProps) {
  const locked = !canEdit;
  const onlineOnly = useOnlineOnly();
  return (
    <tr style={entry.archived ? 'opacity:0.6' : undefined}>
      <td>
        {entry.name}
        <EntryBadges entry={entry} />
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
          <IconButton label={`${t('list.remove')}: ${entry.name}`} guard={onlineOnly(() => onRemove(entry))}>
            <TrashIcon />
          </IconButton>
        </td>
      )}
    </tr>
  );
}

function EntryBadges({ entry }: { entry: EntryView }) {
  return (
    <>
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
    </>
  );
}

/**
 * Compact layout of an entry: name and weight, then product, quantity and line price, then
 * (when the list can be edited) the quantity and worn fields with the remove button.
 */
function EntryLine({ entry, ctx, canEdit, rev, onUpdate, onRemove }: RowProps) {
  const locked = !canEdit;
  const onlineOnly = useOnlineOnly();
  // With the quantity field below, the details only add the unit price where it tells something.
  const unitPrice =
    entry.price && (entry.quantity > 1 || shownPrice(entry.price).foreign)
      ? t('list.unitPrice', { price: unitPriceText(entry.price, ctx) })
      : '';
  const details = [
    [entry.manufacturer, entry.product].filter(Boolean).join(' / '),
    canEdit ? unitPrice : quantityText(entry, ctx),
    !canEdit && entry.wornQuantity > 0 ? t('list.wornCount', { worn: entry.wornQuantity }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <li class="gc-row" style={entry.archived ? 'opacity:0.6' : undefined}>
      <div class="gc-row-line">
        <span class="gc-row-name">
          {entry.name}
          <EntryBadges entry={entry} />
        </span>
        <span class="num">{weight(entry.lineWeightCg, ctx.format)}</span>
      </div>
      <div class="gc-row-line trek-muted">
        <span>{details}</span>
        <span class="num">
          <LinePrice price={entry.price} quantity={entry.quantity} ctx={ctx} />
        </span>
      </div>
      {canEdit && (
        <div class="gc-row-controls">
          <label class="gc-row-field">
            <span aria-hidden="true">{t('list.col.quantity')}</span>
            <NumberField
              value={entry.quantity}
              min={1}
              max={Math.max(MAX_FIELD_QUANTITY, entry.quantity)}
              label={`${t('list.quantity')}: ${entry.name}`}
              disabled={locked}
              rev={rev}
              onCommit={(quantity) => onUpdate(entry, { quantity })}
            />
          </label>
          <label class="gc-row-field">
            <span aria-hidden="true">{t('list.col.worn')}</span>
            <NumberField
              value={entry.wornQuantity}
              min={0}
              max={entry.quantity}
              label={`${t('list.col.worn')}: ${entry.name}`}
              disabled={locked}
              rev={rev}
              onCommit={(wornQuantity) => onUpdate(entry, { wornQuantity })}
            />
          </label>
          <IconButton label={`${t('list.remove')}: ${entry.name}`} guard={onlineOnly(() => onRemove(entry))}>
            <TrashIcon />
          </IconButton>
        </div>
      )}
    </li>
  );
}

function SumLine({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div class="gc-sum-line">
      <dt>{label}</dt>
      <dd class="num">{children}</dd>
    </div>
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

function Group({
  group,
  ctx,
  canEdit,
  rev,
  onUpdate,
  onRemove,
  collapsed,
  onCollapse,
}: Omit<RowProps, 'entry'> & { group: CategoryGroup; collapsed: boolean; onCollapse(collapsed: boolean): void }) {
  const card = (children: ComponentChildren) => (
    <CollapsibleCard
      title={group.name ?? t('list.uncategorized')}
      aside={<span class="num">{weight(group.weightCg, ctx.format)}</span>}
      collapsed={collapsed}
      onCollapse={onCollapse}
    >
      {children}
    </CollapsibleCard>
  );
  if (ctx.compact) {
    return card(
      <>
        <ul class="gc-rows">
          {group.entries.map((entry) => (
            <EntryLine
              key={entry.itemId}
              entry={entry}
              ctx={ctx}
              canEdit={canEdit}
              rev={rev}
              onUpdate={onUpdate}
              onRemove={onRemove}
            />
          ))}
        </ul>
        <div class="gc-row-sum">
          <span>{t('list.total')}</span>
          <span class="num">{weight(group.weightCg, ctx.format)}</span>
        </div>
      </>,
    );
  }
  return card(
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
    </div>,
  );
}

export function ListView({ ctx, listId, go }: Props) {
  const [view, setView] = useState<ListViewModel | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [importing, setImporting] = useState(false);
  // Compact layout: rename, description, share, import and delete wait behind "Edit list".
  const [editing, setEditing] = useState(false);
  const [collapsed, setCollapsed] = useCollapsed(`collapsed:list:${listId}`);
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
      if (offline.state().connection !== 'offline') offline.settle();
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
      if (request === latest.current) setError(isOffline(err) ? t('offline.unavailable') : errorMessage(err));
    }
  }, [listId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Sent edits (or refused ones) are now the server's state; show that.
  useEffect(() => offline.onFlushed(() => void load()), [load]);
  // A Qty/Worn change made online and refused: say why here, as before the queue existed.
  useEffect(
    () =>
      offline.onRefused((edit, err) => {
        if (edit.op !== 'updateEntry' || (edit.input as { listId?: string }).listId !== listId) return false;
        setError(errorMessage(err));
        return true;
      }),
    [listId],
  );
  const connection = useOffline();
  const onlineOnly = useOnlineOnly();
  const isOff = connection.connection === 'offline';

  const patches = new Map<string, EntryPatch>();
  for (const edit of offline.overlay('updateEntry')) {
    const input = edit.input as { listId: string; itemId: string } & EntryPatch;
    if (input.listId === listId) patches.set(input.itemId, { quantity: input.quantity, wornQuantity: input.wornQuantity });
  }
  const loaded = view && applyEntryPatches(view, patches);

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

  /**
   * Queues the entry's full target state (quantity and worn together, worn never above the
   * quantity), so it can be sent late or twice. Online the queue sends it at once.
   */
  const update = (entry: EntryView, patch: EntryPatch) => {
    if (!view) return;
    setError('');
    const quantity = patch.quantity ?? entry.quantity;
    const wornQuantity = Math.min(patch.wornQuantity ?? entry.wornQuantity, quantity);
    offline.enqueue({
      key: entryKey(listId, entry.itemId),
      op: 'updateEntry',
      input: { listId, itemId: entry.itemId, quantity, wornQuantity },
      label: t('offline.label.entry', { name: entry.name, list: view.name, quantity, worn: wornQuantity }),
    });
  };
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

  if (!loaded) {
    return error ? (
      <p class="trek-error" role="alert">
        {error}
      </p>
    ) : (
      <p class="trek-muted">{t('common.loading')}</p>
    );
  }

  const { canEdit, isOwner, totals } = loaded;
  // A list grantee adds from the list owner's closet; the owner (or a grantee whose owner has no closet yet) from their own.
  const closetNav: Nav =
    !isOwner && loaded.ownerClosetId
      ? { view: 'closet', id: loaded.ownerClosetId, target: listId }
      : { view: 'closet', target: listId };
  const shareState = isOwner
    ? t('list.owned')
    : t(canEdit ? 'list.sharedEdit' : 'list.sharedRead', { name: loaded.ownerName });

  const actions = (
    <div class="trek-cluster">
      {canEdit && !ctx.compact && (
        <button type="button" {...onlineOnly(() => go(closetNav), 'trek-btn trek-btn--primary')}>
          {t('list.fromCloset')}
        </button>
      )}
      {isOwner && (
        <button type="button" {...onlineOnly(() => go({ view: 'shares', id: listId }), 'trek-btn trek-btn--secondary')}>
          {t('list.share')}
        </button>
      )}
      {canEdit && (
        <button type="button" {...onlineOnly(() => setImporting(!importing), 'trek-btn trek-btn--secondary')}>
          {t('list.import')}
        </button>
      )}
      {isOwner && (
        <button type="button" {...onlineOnly(() => void deleteList(), 'trek-btn trek-btn--ghost')}>
          {t('list.delete')}
        </button>
      )}
    </div>
  );
  const fields = canEdit && (
    <>
      <div class="trek-cluster">
        <input
          class="trek-input"
          aria-label={t('list.rename')}
          maxLength={200}
          value={name}
          readOnly={isOff}
          onInput={(e) => setName(e.currentTarget.value)}
          onKeyDown={(e) => e.key === 'Enter' && !isOff && rename()}
        />
        <button type="button" disabled={busy} {...onlineOnly(rename, 'trek-btn trek-btn--ghost')}>
          {t('list.rename')}
        </button>
      </div>
      <div class="trek-cluster">
        <textarea
          class="trek-input"
          rows={2}
          aria-label={t('list.description')}
          maxLength={MAX_DESCRIPTION}
          value={description}
          readOnly={isOff}
          onInput={(e) => setDescription(e.currentTarget.value)}
        />
        <button type="button" disabled={busy} {...onlineOnly(saveDescription, 'trek-btn trek-btn--ghost')}>
          {t('list.saveDescription')}
        </button>
      </div>
    </>
  );

  return (
    <div class="trek-stack">
      {/* A direct child of the view, so it stays docked while the whole list scrolls. */}
      <div class="trek-cluster gc-progress">
        <h1 class="trek-title">{loaded.name}</h1>
        <OfflineStatus />
        <span class="gc-pack-weight">
          <span class="trek-muted">{t('list.packWeight')}</span>{' '}
          <span class="num">{weight(totals.packCg, ctx.format)}</span>
        </span>
      </div>
      {ctx.compact ? (
        <>
          <header class="trek-stack">
            <p class="trek-muted">{shareState}</p>
            {!canEdit && loaded.description && <p>{loaded.description}</p>}
            {(canEdit || isOwner) && (
              <div class="trek-cluster">
                {canEdit && (
                  <button type="button" {...onlineOnly(() => go(closetNav), 'trek-btn trek-btn--primary')}>
                    {t('list.fromCloset')}
                  </button>
                )}
                <button
                  type="button"
                  aria-expanded={editing && !isOff}
                  {...onlineOnly(() => setEditing(!editing), 'trek-btn trek-btn--secondary')}
                >
                  {t('list.editDetails')}
                </button>
              </div>
            )}
            {editing && !isOff && (
              <div class="trek-glass trek-stack gc-edit-panel">
                {actions}
                {fields}
              </div>
            )}
          </header>
        </>
      ) : (
        <header class="trek-stack">
          <p class="trek-muted">{shareState}</p>
          {!canEdit && loaded.description && <p>{loaded.description}</p>}
          {actions}
          {fields}
        </header>
      )}

      {error && (
        <p class="trek-error" role="alert">
          {error}
        </p>
      )}

      {importing && <ImportDialog ctx={ctx} target={{ kind: 'list', listId }} onDone={() => void load()} />}

      {loaded.groups.length === 0 && <p class="trek-muted">{t('list.empty')}</p>}
      {loaded.groups.map((group) => (
        <Group
          key={group.name ?? ''}
          group={group}
          ctx={ctx}
          canEdit={canEdit}
          rev={rev}
          onUpdate={update}
          onRemove={remove}
          collapsed={collapsed.has(group.name ?? '')}
          onCollapse={(collapse) => setCollapsed(group.name ?? '', collapse)}
        />
      ))}

      {ctx.compact ? (
        <footer class="trek-glass gc-totals" style="padding:12px" data-testid="list-totals">
          <dl class="gc-sums">
            <SumLine label={t('list.total')}>{weight(totals.weightCg, ctx.format)}</SumLine>
            <SumLine label={t('list.wornWeight')}>{weight(totals.wornCg, ctx.format)}</SumLine>
            <SumLine label={t('list.packWeight')}>{weight(totals.packCg, ctx.format)}</SumLine>
            <SumLine label={t('list.totalPrice')}>
              <Totals totals={totals.price} ctx={ctx} />
            </SumLine>
          </dl>
        </footer>
      ) : (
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
      )}
    </div>
  );
}
