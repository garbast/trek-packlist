import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { call } from '../api';
import type { TrekContext } from '../context';
import { t } from '../i18n';
import type { CategoryDto, ClosetSummary, ItemDto, SaveItemInput } from '../../server/closet/closetService';
import type { ListSummary } from '../../server/lists/listService';
import { CategoryManager } from './closet/CategoryManager';
import { ItemTable } from './closet/ItemTable';
import { ImportDialog } from './ImportDialog';
import { ItemForm } from './ItemForm';

const PAGE_SIZE = 200;
const SEARCH_DEBOUNCE_MS = 250;

interface ClosetData {
  categories: CategoryDto[];
  items: ItemDto[];
  total: number;
}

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
  const [page, setPage] = useState(0);
  const [showArchived, setShowArchived] = useState(false);
  const [targetListId, setTargetListId] = useState(initialTargetListId ?? '');
  const [importing, setImporting] = useState(false);
  const [form, setForm] = useState<{ item?: ItemDto } | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const shared = closetId === 'shared';

  const fail = (err: unknown) => (isUnavailable(err) ? setUnavailable(true) : setError(errorMessage(err)));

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
      setPage(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchText]);

  // Latest wins: overlapping reloads (rapid ticks, typing, paging) must not let a
  // slower, older response overwrite a newer one.
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    if (!summary) return;
    const seq = ++loadSeq.current;
    try {
      const next = await call<ClosetData>('getCloset', {
        closetId: summary.id,
        search: search || undefined,
        includeArchived: showArchived,
        offset: page * PAGE_SIZE,
        limit: PAGE_SIZE,
      });
      if (seq === loadSeq.current) setData(next);
    } catch (err) {
      if (seq === loadSeq.current) fail(err);
    }
  }, [summary?.id, search, showArchived, page]);

  useEffect(() => {
    void load();
  }, [load]);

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
  const toggleTarget = async (itemId: string, checked: boolean) => {
    setError('');
    const listId = targetListId;
    try {
      await call(checked ? 'addEntry' : 'removeEntry', { listId, itemId });
      const listName = lists.find((l) => l.id === listId)?.name ?? '';
      loadSeq.current++; // an older in-flight reload must not undo this row
      setData((d) =>
        d && {
          ...d,
          items: d.items.map((i) =>
            i.id !== itemId
              ? i
              : {
                  ...i,
                  inLists: checked
                    ? [...i.inLists.filter((l) => l.id !== listId), { id: listId, name: listName }]
                    : i.inLists.filter((l) => l.id !== listId),
                },
          ),
        },
      );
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
        {closets ? <SharedClosets closets={closets} onOpen={onOpen} /> : <p class="trek-muted">{t('common.loading')}</p>}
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
  // Ticking needs list edit access; adding also needs the item to come from the list owner's
  // closet or a closet the viewer can edit (mirrors canAddItemToList on the server).
  const target = lists.find((l) => l.id === targetListId);
  const canRemoveFromTarget = target !== undefined;
  const canAddToTarget = target !== undefined && (canEdit || target.ownerId === summary.ownerId);
  const from = data.total === 0 ? 0 : page * PAGE_SIZE + 1;
  const to = Math.min((page + 1) * PAGE_SIZE, data.total);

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
            class="trek-btn trek-btn--primary"
            onClick={() => {
              setFormError('');
              setForm({});
            }}
          >
            {t('closet.addItem')}
          </button>
        )}
        {isOwn && canEdit && (
          <button type="button" class="trek-btn trek-btn--secondary" onClick={() => setImporting(!importing)}>
            {t('list.import')}
          </button>
        )}
        <input
          type="search"
          class="trek-input"
          aria-label={t('closet.search')}
          placeholder={t('closet.search')}
          value={searchText}
          onInput={(e) => setSearchText(e.currentTarget.value)}
        />
        <label class="trek-cluster">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => {
              setShowArchived(e.currentTarget.checked);
              setPage(0);
            }}
          />
          {t('closet.showArchived')}
        </label>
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
      </div>

      {importing && <ImportDialog ctx={ctx} target={{ kind: 'closet' }} onDone={() => void load()} />}

      {form && (
        <section class="trek-glass" style="padding:12px">
          <h2 class="trek-subtitle">{form.item ? t('item.edit') : t('item.new')}</h2>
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
        </section>
      )}

      <ItemTable
        items={data.items}
        categories={data.categories}
        env={ctx.format}
        canEdit={canEdit}
        isOwn={isOwn}
        targetListId={targetListId}
        canAddToTarget={canAddToTarget}
        canRemoveFromTarget={canRemoveFromTarget}
        onToggleTarget={(item, checked) => void toggleTarget(item.id, checked)}
        onEdit={(item) => {
          setFormError('');
          setForm({ item });
        }}
        onArchive={(item) => run(() => call('setArchived', { id: item.id, archived: !item.archived }))}
        onDelete={remove}
      />

      {data.total > PAGE_SIZE && (
        <div class="trek-cluster">
          <button type="button" class="trek-btn trek-btn--ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>
            {t('common.previous')}
          </button>
          <span class="trek-muted">{t('common.page', { from, to, total: data.total })}</span>
          <button type="button" class="trek-btn trek-btn--ghost" disabled={to >= data.total} onClick={() => setPage(page + 1)}>
            {t('common.next')}
          </button>
        </div>
      )}

      <CategoryManager
        closetId={summary.id}
        categories={data.categories}
        canEdit={canEdit}
        onChanged={() => void load()}
        onError={setError}
      />
    </div>
  );
}
