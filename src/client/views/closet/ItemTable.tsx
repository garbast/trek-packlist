import { money, weight, type FormatEnv } from '../../format';
import { ArchiveIcon, IconButton, PencilIcon, TrashIcon, UnarchiveIcon } from '../../icons';
import { t } from '../../i18n';
import { useEffect, useState } from 'preact/hooks';
import type { CategoryDto, ClosetGroup, ItemDto } from '../../../server/closet/closetService';
import { Card } from '../Card';

interface Props {
  groups: ClosetGroup[];
  categories: CategoryDto[];
  /** Items per card page. */
  pageSize: number;
  onPage(categoryId: string | null, offset: number): void;
  env: FormatEnv;
  canEdit: boolean;
  isOwn: boolean;
  targetListId: string;
  /** The viewer may add items of this closet to the target list (independent of closet edit rights). */
  canAddToTarget: boolean;
  canRemoveFromTarget: boolean;
  onToggleTarget(item: ItemDto, checked: boolean): void;
  /** Sets the item's quantity in the target list, adding the item when it is not in it yet. */
  onTargetQuantity(item: ItemDto, quantity: number): void;
  onEdit(item: ItemDto): void;
  onArchive(item: ItemDto): void;
  onDelete(item: ItemDto): void;
}

/** The sandboxed frame has no allow-popups; the host opens http(s) URLs in a new tab instead. */
const openExternal = (url: string) => (event: Event) => {
  event.preventDefault();
  trek.openExternal(url);
};

export function ItemTable(props: Props) {
  const { groups, categories, pageSize, onPage } = props;
  if (groups.length === 0) return <p class="trek-muted">{t('closet.empty')}</p>;
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  return (
    <>
      {groups.map((group) => {
        const name = (group.categoryId && categoryName.get(group.categoryId)) || t('closet.uncategorized');
        const from = group.offset + 1;
        const to = Math.min(group.offset + pageSize, group.total);
        return (
          <Card key={group.categoryId ?? ''} title={name}>
            <CategoryTable {...props} items={group.items} />
            {group.total > pageSize && (
              <div class="trek-cluster">
                <button
                  type="button"
                  class="trek-btn trek-btn--ghost"
                  disabled={group.offset === 0}
                  onClick={() => onPage(group.categoryId, Math.max(group.offset - pageSize, 0))}
                >
                  {t('common.previous')}
                </button>
                <span class="trek-muted">{t('common.page', { from, to, total: group.total })}</span>
                <button
                  type="button"
                  class="trek-btn trek-btn--ghost"
                  disabled={to >= group.total}
                  onClick={() => onPage(group.categoryId, group.offset + pageSize)}
                >
                  {t('common.next')}
                </button>
              </div>
            )}
          </Card>
        );
      })}
    </>
  );
}

/** Two digits fit the field; larger counts are set in the list view. */
const MAX_TARGET_QUANTITY = 99;

/** The item's quantity in the target list, empty while the item is not in it. Commits on change or blur. */
function TargetQuantity({ item, current, disabled, onCommit }: {
  item: ItemDto;
  current: number | undefined;
  disabled: boolean;
  onCommit(quantity: number): void;
}) {
  const shown = current === undefined ? '' : String(current);
  const [value, setValue] = useState(shown);
  useEffect(() => setValue(shown), [shown]);
  const commit = (raw: string) => {
    if (raw.trim() === '') return setValue(shown);
    const next = Number(raw);
    if (!Number.isInteger(next) || next < 1 || next > MAX_TARGET_QUANTITY) return setValue(shown);
    if (next !== current) onCommit(next);
  };
  return (
    <input
      type="number"
      class="trek-input gc-qty-input"
      inputMode="numeric"
      min={1}
      max={MAX_TARGET_QUANTITY}
      aria-label={`${t('list.quantity')}: ${item.name}`}
      value={value}
      disabled={disabled}
      onInput={(e) => setValue(e.currentTarget.value)}
      onChange={(e) => commit(e.currentTarget.value)}
      onBlur={(e) => commit(e.currentTarget.value)}
    />
  );
}

/** The number of lists holding an item; the list names show on click. */
function InLists({ lists }: { lists: ItemDto['inLists'] }) {
  // Fixed to the window: the table's horizontal scroll container would clip it otherwise.
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [at]);
  if (lists.length === 0) return null;
  const toggle = (button: HTMLElement) => {
    if (at) return setAt(null);
    const r = button.getBoundingClientRect();
    setAt({ top: r.bottom + 4, right: window.innerWidth - r.right });
  };
  return (
    <>
      <button
        type="button"
        class="trek-btn trek-btn--ghost gc-count-btn"
        aria-label={lists.length === 1 ? t('closet.inListsOne') : t('closet.inListsCount', { count: lists.length })}
        aria-expanded={at !== null}
        onClick={(e) => toggle(e.currentTarget)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => e.key === 'Escape' && setAt(null)}
      >
        {lists.length}
      </button>
      {at && (
        <span role="tooltip" class="trek-glass gc-popover" style={{ position: 'fixed', top: `${at.top}px`, right: `${at.right}px` }}>
          {lists.map((l) => l.name).join(', ')}
        </span>
      )}
    </>
  );
}

function CategoryTable(props: Props & { items: ItemDto[] }) {
  const { items, env, canEdit, isOwn, targetListId } = props;
  return (
    <div class="gc-table-wrap">
      <table class="trek-table gc-table gc-table--closet">
        {/* Same columns in every card, so they line up from card to card. */}
        <colgroup>
          {targetListId && <col class="col-target" />}
          <col class="col-name" />
          <col class="col-product" />
          <col class="col-weight" />
          <col class="col-price" />
          <col class="col-lists" />
          {canEdit && <col class="col-actions" />}
        </colgroup>
        <thead>
          <tr>
            {targetListId && <th scope="col">{t('closet.col.inTarget')}</th>}
            <th scope="col">{t('closet.col.name')}</th>
            <th scope="col">{t('closet.col.product')}</th>
            <th scope="col" class="num">{t('closet.col.weight')}</th>
            <th scope="col" class="num">{t('closet.col.price')}</th>
            <th scope="col" class="num">{t('closet.col.lists')}</th>
            {canEdit && <th scope="col">{t('closet.col.actions')}</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const price = item.price ? money(item.price.cents, item.price.currency, env) : '';
            const entry = item.inLists.find((l) => l.id === targetListId);
            const inTarget = entry !== undefined;
            const targetDisabled = inTarget ? !props.canRemoveFromTarget : !props.canAddToTarget;
            return (
              <tr key={item.id} style={item.archived ? 'opacity:0.6' : undefined}>
                {targetListId && (
                  <td>
                    <div class="trek-cluster" style="gap:6px;flex-wrap:nowrap">
                      <input
                        type="checkbox"
                        aria-label={`${t('closet.inTargetLabel')}: ${item.name}`}
                        checked={inTarget}
                        disabled={targetDisabled}
                        onChange={(e) => props.onToggleTarget(item, e.currentTarget.checked)}
                      />
                      <TargetQuantity
                        item={item}
                        current={entry?.quantity}
                        disabled={targetDisabled}
                        onCommit={(quantity) => props.onTargetQuantity(item, quantity)}
                      />
                    </div>
                  </td>
                )}
                <td>
                  {item.url ? (
                    <a href={item.url} rel="noopener noreferrer" onClick={openExternal(item.url)}>
                      {item.name}
                    </a>
                  ) : (
                    item.name
                  )}
                  {item.archived && <span class="trek-muted"> ({t('closet.archived')})</span>}
                </td>
                <td>{[item.manufacturer, item.product].filter(Boolean).join(' / ')}</td>
                <td class="num">{weight(item.weightCg, env)}</td>
                <td class="num" title={price}>
                  {price}
                </td>
                <td class="num">
                  <InLists lists={item.inLists} />
                </td>
                {canEdit && (
                  <td>
                    <div class="trek-cluster" style="gap:2px;flex-wrap:nowrap">
                      <IconButton label={t('common.edit')} onClick={() => props.onEdit(item)}>
                        <PencilIcon />
                      </IconButton>
                      <IconButton
                        label={item.archived ? t('closet.unarchive') : t('closet.archive')}
                        onClick={() => props.onArchive(item)}
                      >
                        {item.archived ? <UnarchiveIcon /> : <ArchiveIcon />}
                      </IconButton>
                      {isOwn && (
                        <IconButton label={t('closet.deleteItem')} onClick={() => props.onDelete(item)}>
                          <TrashIcon />
                        </IconButton>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
