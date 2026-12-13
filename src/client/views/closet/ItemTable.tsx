import { money, weight, type FormatEnv } from '../../format';
import { ArchiveIcon, IconButton, PencilIcon, TrashIcon, UnarchiveIcon } from '../../icons';
import { t } from '../../i18n';
import { useState } from 'preact/hooks';
import type { CategoryDto, ClosetGroup, ItemDto } from '../../../server/closet/closetService';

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
          <section key={group.categoryId ?? ''} class="trek-glass trek-stack" style="padding:12px" aria-label={name}>
            <h3 class="trek-subtitle gc-group-title">{name}</h3>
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
          </section>
        );
      })}
    </>
  );
}

/** The number of lists holding an item; the list names show on click. */
function InLists({ lists }: { lists: ItemDto['inLists'] }) {
  const [open, setOpen] = useState(false);
  if (lists.length === 0) return null;
  return (
    <span class="gc-popover-anchor">
      <button
        type="button"
        class="trek-btn trek-btn--ghost gc-count-btn"
        aria-label={t('closet.inListsCount', { count: lists.length })}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
      >
        {lists.length}
      </button>
      {open && (
        <span role="tooltip" class="trek-glass gc-popover">
          {lists.map((l) => l.name).join(', ')}
        </span>
      )}
    </span>
  );
}

function CategoryTable(props: Props & { items: ItemDto[] }) {
  const { items, env, canEdit, isOwn, targetListId } = props;
  return (
    <table class="trek-table gc-table">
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
          const inTarget = item.inLists.some((l) => l.id === targetListId);
          return (
            <tr key={item.id} style={item.archived ? 'opacity:0.6' : undefined}>
              {targetListId && (
                <td>
                  <input
                    type="checkbox"
                    aria-label={`${t('closet.inTargetLabel')}: ${item.name}`}
                    checked={inTarget}
                    disabled={inTarget ? !props.canRemoveFromTarget : !props.canAddToTarget}
                    onChange={(e) => props.onToggleTarget(item, e.currentTarget.checked)}
                  />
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
  );
}
