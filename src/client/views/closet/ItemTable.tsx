import { money, weight, type FormatEnv } from '../../format';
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

export function ItemTable(props: Props) {
  const { items, categories, env, canEdit, isOwn, targetListId } = props;
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));

  if (items.length === 0) return <p class="trek-muted">{t('closet.empty')}</p>;

  return (
    <table class="trek-table" style="width:100%">
      <thead>
        <tr>
          {targetListId && <th scope="col">{t('closet.col.inTarget')}</th>}
          <th scope="col">{t('closet.col.name')}</th>
          <th scope="col">{t('closet.col.product')}</th>
          <th scope="col">{t('closet.col.category')}</th>
          <th scope="col">{t('closet.col.weight')}</th>
          <th scope="col">{t('closet.col.price')}</th>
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
                  <a
                    href={item.url}
                    rel="noopener noreferrer"
                    onClick={openExternal(item.url)}
                  >
                    {item.name}
                  </a>
                ) : (
                  item.name
                )}
                {item.archived && <span class="trek-muted"> ({t('closet.archived')})</span>}
              </td>
              <td>{[item.manufacturer, item.product].filter(Boolean).join(' / ')}</td>
              <td>{item.categoryId ? (categoryName.get(item.categoryId) ?? '') : ''}</td>
              <td>{weight(item.weightCg, env)}</td>
              <td title={price}>{price}</td>
              <td>{item.inLists.map((l) => l.name).join(', ')}</td>
              {canEdit && (
                <td>
                  <div class="trek-cluster">
                    <button type="button" class="trek-btn trek-btn--ghost" onClick={() => props.onEdit(item)}>
                      {t('common.edit')}
                    </button>
                    <button type="button" class="trek-btn trek-btn--ghost" onClick={() => props.onArchive(item)}>
                      {item.archived ? t('closet.unarchive') : t('closet.archive')}
                    </button>
                    {isOwn && (
                      <button type="button" class="trek-btn trek-btn--ghost" onClick={() => props.onDelete(item)}>
                        {t('closet.deleteItem')}
                      </button>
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
