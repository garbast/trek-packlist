import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { call, isOffline } from '../api';
import type { TrekContext } from '../context';
import { useCollapsed } from '../collapsed';
import { t } from '../i18n';
import { offline, useOffline } from '../offline';
import type { CategoryDto, ClosetGroup, ClosetSummary, ItemDto, SaveItemInput } from '../../server/closet/closetService';
import type { ListSummary } from '../../server/lists/listService';
import { CategoryManager } from './closet/CategoryManager';
import { ItemTable } from './closet/ItemTable';
import { ImportDialog } from './ImportDialog';
import { ItemForm } from './ItemForm';
import { Card } from './Card';
import { Modal } from './Modal';
import { OfflineStatus, useOnlineOnly } from './OfflineStatus';

/** Items per category card; each card pages on its own. */
const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 250;

export interface ClosetData {
  categories: CategoryDto[];
  groups: ClosetGroup[];
}

const groupKey = (categoryId: string | null) => categoryId ?? '';

interface Props {
  ctx: TrekContext;
  /** `undefined` is the viewer's own closet, `'shared'` the closets shared with the viewer. */
  closetId?: string;
  /** List preselected as target ("+ from closet" in the list view). */
  targetListId?: string;
  onOpen(closetId: string): void;
}

const errorMessage = (err: unknown): string =>
  (err as { code?: string }).code === 'forbidden' ? t('closet.forbidden') : (err as Error).message;

/** Forbidden and not found look the same on purpose: the closet is unknown, revoked or never was visible. */
const isUnavailable = (err: unknown): boolean => {
  const code = (err as { code?: string }).code;
  return code === 'forbidden' || code === 'not_found';
};

/**
 * The closet with queued archive edits applied: the item takes its new state, and while
 * archived items are hidden it leaves its card (whose count drops with it).
 */
export function applyArchived(data: ClosetData, archived: ReadonlyMap<string, boolean>, showArchived: boolean): ClosetData {
  if (archived.size === 0) return data;
  return {
    ...data,
    groups: data.groups.map((group) => {
      if (!group.items.some((i) => archived.has(i.id))) return group;
      const items = group.items.map((i) => (archived.has(i.id) ? { ...i, archived: archived.get(i.id)! } : i));
      const shown = showArchived ? items : items.filter((i) => !i.archived);
      return { ...group, items: shown, total: group.total - (items.length - shown.length) };
    }),
  };
}

/** Offline search: the loaded items whose name or product holds `search`, empty cards dropped. */
export function filterLoaded(data: ClosetData, search: string): ClosetData {
  const needle = search.trim().toLowerCase();
  if (!needle) return data;
  const groups = data.groups
    .map((group) => {
      const items = group.items.filter((i) => `${i.name}\n${i.product ?? ''}`.toLowerCase().includes(needle));
      return { ...group, items, total: items.length, offset: 0 };
    })
    .filter((group) => group.items.length > 0);
  return { ...data, groups };
}

function SharedClosets({ closets, onOpen }: { closets: ClosetSummary[]; onOpen(id: string): void }) {
  const shared = closets.filter((c) => !c.isOwn);
  if (shared.length === 0) return <p class="trek-muted">{t('closet.noShared')}</p>;
  return (
    <ul class="trek-stack" style="list-style:none;margin:0;padding:0">
      {shared.map((c) => (
        <li key={c.id} class="trek-cluster">
          <span style="flex:1">{t('closet.owner', { name: c.ownerName })}</span>
          <button type="button" class="trek-btn trek-btn--secondary" onClick={() => onOpen(c.id)}>
            {t('common.open')}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function ClosetView({ ctx, closetId, targetListId: initialTargetListId, onOpen }: Props) {
  const [closets, setClosets] = useState<ClosetSummary[] | null>(null);
  const [summary, setSummary] = useState<ClosetSummary | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [lists, setLists] = useState<ListSummary[]>([]);
  const [data, setData] = useState<ClosetData | null>(null);
  const [error, setError] = useState('');
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [targetListId, setTargetListId] = useState(initialTargetListId ?? '');
  const [importing, setImporting] = useState(false);
  const [form, setForm] = useState<{ item?: ItemDto } | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const shared = closetId === 'shared';
  const [collapsed, setCollapsed] = useCollapsed(summary ? `collapsed:closet:${summary.id}` : null);

  const isOff = useOffline().connection === 'offline';
  const onlineOnly = useOnlineOnly();
  const hasData = useRef(false);
  hasData.current = data !== null;
  // Offline a reload that misses the read cache keeps what is shown; with nothing shown yet it says so.
  const fail = (err: unknown) => {
    if (isOffline(err)) {
      if (!hasData.current) setError(t('offline.unavailable'));
      return;
    }
    if (isUnavailable(err)) setUnavailable(true);
    else setError(errorMessage(err));
  };

  useEffect(() => {
    if (shared) {
      call<ClosetSummary[]>('listClosets', {}).then(setClosets, fail);
    } else if (closetId) {
      // Works for any closet the viewer can view, including the list owner's closet seen through a list grant.
      call<ClosetSummary>('getClosetSummary', { closetId }).then(setSummary, fail);
    } else {
      call<ClosetSummary[]>('listClosets', {}).then((all) => setSummary(all.find((c) => c.isOwn) ?? null), fail);
    }
    call<ListSummary[]>('myLists', {}).then(setLists, () => {});
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchText.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchText]);

  // Latest wins: overlapping reloads (rapid ticks, typing, paging) must not let a
  // slower, older response overwrite a newer one.
  const loadSeq = useRef(0);
  // Card offsets survive a reload after an edit, so a paged card stays on its page.
  const offsets = useRef(new Map<string, number>());
  const filter = { search: search || undefined, includeArchived: showArchived, limit: PAGE_SIZE };

  const loadGroup = async (categoryId: string | null, offset: number) => {
    if (!summary) return;
    const seq = loadSeq.current;
    try {
      const next = await call<ClosetData>('getCloset', { closetId: summary.id, ...filter, categoryId, offset });
      const group = next.groups[0];
      if (seq !== loadSeq.current || !group) return;
      offsets.current.set(groupKey(categoryId), offset);
      setData((d) => d && { ...d, groups: d.groups.map((g) => (g.categoryId === categoryId ? group : g)) });
    } catch (err) {
      if (seq !== loadSeq.current) return;
      if (isOffline(err)) offline.showHint(t('offline.unavailable'));
      else fail(err);
    }
  };

  const load = useCallback(async () => {
    if (!summary) return;
    const seq = ++loadSeq.current;
    try {
      const next = await call<ClosetData>('getCloset', { closetId: summary.id, ...filter });
      if (seq !== loadSeq.current) return;
      if (offline.state().connection !== 'offline') offline.settle();
      setData(next);
      for (const g of next.groups) {
        const offset = offsets.current.get(groupKey(g.categoryId)) ?? 0;
        if (offset > 0 && offset < g.total) void loadGroup(g.categoryId, offset);
      }
    } catch (err) {
      if (seq === loadSeq.current) fail(err);
    }
  }, [summary?.id, search, showArchived]);

  // A new search or archive filter starts every card on its first page.
  useEffect(() => offsets.current.clear(), [search, showArchived]);

  useEffect(() => {
    void load();
  }, [load]);

  // Sent archive edits are the server's state now; a search typed offline gets its real answer.
  useEffect(() => offline.onFlushed(() => void load()), [load]);
  const wasOff = useRef(isOff);
  useEffect(() => {
    if (wasOff.current && !isOff) void load();
    wasOff.current = isOff;
  }, [isOff, load]);

  const run = async (action: () => Promise<unknown>) => {
    setError('');
    try {
      await action();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  // A tick changes one row only: update it in place instead of reloading the whole
  // closet (a reload costs several host RPCs and fast ticking hit the host's rate limit).
  const patchTarget = (listId: string, itemId: string, quantity: number | null) => {
    const listName = lists.find((l) => l.id === listId)?.name ?? '';
    loadSeq.current++; // an older in-flight reload must not undo this row
    const patch = (i: ItemDto): ItemDto => {
      if (i.id !== itemId) return i;
      const others = i.inLists.filter((l) => l.id !== listId);
      return { ...i, inLists: quantity === null ? others : [...others, { id: listId, name: listName, quantity }] };
    };
    setData((d) => d && { ...d, groups: d.groups.map((g) => ({ ...g, items: g.items.map(patch) })) });
  };

  const toggleTarget = async (itemId: string, checked: boolean) => {
    setError('');
    const listId = targetListId;
    try {
      await call(checked ? 'addEntry' : 'removeEntry', { listId, itemId });
      patchTarget(listId, itemId, checked ? 1 : null);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const setTargetQuantity = async (item: ItemDto, quantity: number) => {
    setError('');
    const listId = targetListId;
    const inTarget = item.inLists.some((l) => l.id === listId);
    try {
      await call(inTarget ? 'updateEntry' : 'addEntry', { listId, itemId: item.id, quantity });
      patchTarget(listId, item.id, quantity);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const save = async (input: SaveItemInput) => {
    setSaving(true);
    setFormError('');
    try {
      await call('saveItem', input);
      setForm(null);
      await load();
    } catch (err) {
      const code = (err as { code?: string }).code;
      setFormError(code === 'bad_request' ? t('item.error.save') : errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (item: ItemDto) => {
    const ok = await trek.confirm({
      message: t('closet.deleteConfirm', { name: item.name }),
      confirmLabel: t('common.delete'),
      cancelLabel: t('common.cancel'),
      danger: true,
    });
    if (ok) await run(() => call('deleteItem', { id: item.id }));
  };

  if (shared) {
    return (
      <div class="trek-stack">
        <h1 class="trek-title">{t('view.sharedClosets')}</h1>
        {error && <p class="trek-error" role="alert">{error}</p>}
        <Card title={t('view.sharedClosets')} showTitle={false}>
          {closets ? <SharedClosets closets={closets} onOpen={onOpen} /> : <p class="trek-muted">{t('common.loading')}</p>}
        </Card>
      </div>
    );
  }

  if (unavailable) return <p class="trek-muted">{t('closet.unavailable')}</p>;

  if (!summary || !data) {
    return error ? (
      <p class="trek-error" role="alert">
        {error}
      </p>
    ) : (
      <p class="trek-muted">{t('common.loading')}</p>
    );
  }

  const { canEdit, isOwn } = summary;
  const archived = new Map<string, boolean>();
  for (const edit of offline.overlay('setArchived')) {
    const input = edit.input as { id: string; archived: boolean };
    archived.set(input.id, input.archived);
  }
  const withArchived = applyArchived(data, archived, showArchived);
  const shown = isOff ? filterLoaded(withArchived, searchText) : withArchived;

  /** Own closet: queued, so it works offline; elsewhere straight to the server as before. */
  const archive = (item: ItemDto) => {
    if (!isOwn) return run(() => call('setArchived', { id: item.id, archived: !item.archived }));
    setError('');
    const toArchive = !item.archived;
    offline.enqueue({
      key: `archived:${item.id}`,
      op: 'setArchived',
      input: { id: item.id, archived: toArchive },
      label: t(toArchive ? 'offline.label.archived' : 'offline.label.unarchived', { name: item.name }),
    });
  };
  // Ticking needs list edit access; adding also needs the item to come from the list owner's
  // closet or a closet the viewer can edit (mirrors canAddItemToList on the server).
  const target = lists.find((l) => l.id === targetListId);
  const canRemoveFromTarget = target !== undefined;
  const canAddToTarget = target !== undefined && (canEdit || target.ownerId === summary.ownerId);

  return (
    <div class="trek-stack">
      <h1 class="trek-title">{isOwn ? t('view.closet') : t('closet.owner', { name: summary.ownerName })}</h1>
      {!canEdit && <p class="trek-muted">{t('closet.readOnly')}</p>}
      {error && (
        <p class="trek-error" role="alert">
          {error}
        </p>
      )}

      <div class="trek-cluster">
        {canEdit && (
          <button
            type="button"
            {...onlineOnly(() => {
              setFormError('');
              setForm({});
            }, 'trek-btn trek-btn--primary')}
          >
            {t('closet.addItem')}
          </button>
        )}
        {isOwn && canEdit && (
          <button type="button" {...onlineOnly(() => setImporting(!importing), 'trek-btn trek-btn--secondary')}>
            {t('list.import')}
          </button>
        )}
        <label class="trek-cluster">
          <input
            type="checkbox"
            checked={showArchived}
            {...onlineOnly()}
            onChange={(e) => {
              setShowArchived(e.currentTarget.checked);
            }}
          />
          {t('closet.showArchived')}
        </label>
      </div>

      {/* Search and target list stay docked while the closet scrolls; a direct child of the view so sticky holds. */}
      <div class="trek-cluster gc-progress gc-closet-bar">
        <input
          type="search"
          class="trek-input"
          aria-label={t('closet.search')}
          placeholder={t('closet.search')}
          value={searchText}
          onInput={(e) => setSearchText(e.currentTarget.value)}
        />
        {/* Own wrapper: the design kit puts its dropdown next to the select, which must not
            shift the siblings Preact inserts after it (the offline line). */}
        <span class="gc-select-wrap">
          <select
            class="trek-select"
            aria-label={t('closet.targetList')}
            value={targetListId}
            onChange={(e) => setTargetListId(e.currentTarget.value)}
          >
            <option value="">{t('closet.noTargetList')}</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </span>
        <OfflineStatus />
        {isOff && searchText.trim() && <span class="trek-muted gc-offline-status">{t('offline.searchLoaded')}</span>}
      </div>

      {importing && <ImportDialog ctx={ctx} target={{ kind: 'closet' }} onDone={() => void load()} />}

      {form && (
        <Modal title={form.item ? t('item.edit') : t('item.new')} onClose={() => setForm(null)}>
          <ItemForm
            key={form.item?.id ?? 'new'}
            closetId={summary.id}
            categories={data.categories}
            env={ctx.format}
            currency={ctx.currency}
            item={form.item}
            busy={saving}
            error={formError}
            onSubmit={save}
            onCancel={() => setForm(null)}
          />
        </Modal>
      )}

      <ItemTable
        groups={shown.groups}
        categories={data.categories}
        pageSize={PAGE_SIZE}
        onPage={(categoryId, offset) => void loadGroup(categoryId, offset)}
        env={ctx.format}
        canEdit={canEdit}
        isOwn={isOwn}
        targetListId={targetListId}
        canAddToTarget={canAddToTarget}
        canRemoveFromTarget={canRemoveFromTarget}
        onToggleTarget={(item, checked) => void toggleTarget(item.id, checked)}
        onTargetQuantity={(item, quantity) => void setTargetQuantity(item, quantity)}
        onEdit={(item) => {
          setFormError('');
          setForm({ item });
        }}
        onArchive={(item) => void archive(item)}
        onDelete={remove}
        compact={ctx.compact}
        collapsed={collapsed}
        onCollapse={setCollapsed}
      />

      {/* Categories need the server; offline the whole manager stays visible but disabled. */}
      <fieldset class="gc-fieldset" disabled={isOff} title={isOff ? t('offline.needsConnection') : undefined}>
        <CategoryManager
          closetId={summary.id}
          categories={data.categories}
          canEdit={canEdit}
          onChanged={() => void load()}
          onError={setError}
        />
      </fieldset>
    </div>
  );
}
