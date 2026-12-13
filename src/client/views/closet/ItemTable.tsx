import { money, weight, type FormatEnv } from '../../format';
import { ArchiveIcon, IconButton, PencilIcon, TrashIcon, UnarchiveIcon } from '../../icons';
import { t } from '../../i18n';
import type { CategoryDto, ItemDto } from '../../../server/closet/closetService';

interface Props {
  items: ItemDto[];
  categories: CategoryDto[];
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

interface Group {
  id: string;
  name: string;
  items: ItemDto[];
}

/** One group per category that has items on this page, in category order; uncategorized last. */
function groupByCategory(items: ItemDto[], categories: CategoryDto[]): Group[] {
  const known = new Set(categories.map((c) => c.id));
  const groups: Group[] = categories.map((c) => ({ id: c.id, name: c.name, items: [] }));
  const other: Group = { id: '', name: t('closet.uncategorized'), items: [] };
  const byId = new Map(groups.map((g) => [g.id, g]));
  for (const item of items) {
    (item.categoryId && known.has(item.categoryId) ? byId.get(item.categoryId)! : other).items.push(item);
  }
  return [...groups, other].filter((g) => g.items.length > 0);
}

export function ItemTable(props: Props) {
  const { items, categories } = props;
  if (items.length === 0) return <p class="trek-muted">{t('closet.empty')}</p>;
  return (
    <>
      {groupByCategory(items, categories).map((group) => (
        <section key={group.id} class="trek-glass trek-stack" style="padding:12px" aria-label={group.name}>
          <h2 class="trek-subtitle">{group.name}</h2>
          <CategoryTable {...props} items={group.items} />
        </section>
      ))}
    </>
  );
}

function CategoryTable(props: Props) {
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
          <th scope="col">{t('closet.col.lists')}</th>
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
                    aria-label={`${t('closet.col.inTarget')}: ${item.name}`}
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
              <td>{item.inLists.map((l) => l.name).join(', ')}</td>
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
