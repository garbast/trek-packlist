import { money, weight, type FormatEnv } from '../../format';
import { ArchiveIcon, IconButton, LinkIcon, MoreIcon, PencilIcon, TrashIcon, UnarchiveIcon } from '../../icons';
import { t } from '../../i18n';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import type { CategoryDto, ClosetGroup, ItemDto } from '../../../server/closet/closetService';
import { useOffline } from '../../offline';
import { CollapsibleCard } from '../Card';
import { useOnlineOnly } from '../OfflineStatus';
import { MAX_FIELD_QUANTITY, NumberField } from '../NumberField';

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
  /** Rows instead of a table (phone or narrow frame). */
  compact: boolean;
  /** Collapsed cards by category id (the uncategorized card by the empty string). */
  collapsed: ReadonlySet<string>;
  onCollapse(categoryKey: string, collapsed: boolean): void;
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
        const key = group.categoryId ?? '';
        return (
          <CollapsibleCard
            key={key}
            title={name}
            aside={
              <span class="trek-countpill" aria-label={t('closet.itemCount', { count: group.total })}>
                {group.total}
              </span>
            }
            collapsed={props.collapsed.has(key)}
            onCollapse={(collapse) => props.onCollapse(key, collapse)}
          >
            {props.compact ? <CategoryRows {...props} items={group.items} /> : <CategoryTable {...props} items={group.items} />}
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
          </CollapsibleCard>
        );
      })}
    </>
  );
}

/** Where a popup fixed to the window opens: below its trigger, on the side the trigger sits. */
type Anchor = { top: string; left?: string; right?: string };

function anchorBelow(el: HTMLElement): Anchor {
  const r = el.getBoundingClientRect();
  const top = `${r.bottom + 4}px`;
  // A trigger in the left half opens to the right, so the popup never leaves the frame on the left.
  return r.left < window.innerWidth / 2 ? { top, left: `${r.left}px` } : { top, right: `${window.innerWidth - r.right}px` };
}

/** The number of lists holding an item; the list names show on click. */
function InLists({ lists, verbose = false }: { lists: ItemDto['inLists']; verbose?: boolean }) {
  // Fixed to the window: the table's horizontal scroll container would clip it otherwise.
  const [at, setAt] = useState<Anchor | null>(null);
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
  const label = lists.length === 1 ? t('closet.inListsOne') : t('closet.inListsCount', { count: lists.length });
  const toggle = (button: HTMLElement) => {
    if (at) return setAt(null);
    setAt(anchorBelow(button));
  };
  return (
    <>
      <button
        type="button"
        class={verbose ? 'gc-lists-link' : 'trek-btn trek-btn--ghost gc-count-btn'}
        aria-label={verbose ? undefined : label}
        aria-expanded={at !== null}
        onClick={(e) => toggle(e.currentTarget)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => e.key === 'Escape' && setAt(null)}
      >
        {verbose ? label : lists.length}
      </button>
      {at &&
        // In the body: the cards' backdrop-filter would make them the frame of a fixed popup.
        createPortal(
          <span role="tooltip" class="trek-glass gc-popover" style={{ position: 'fixed', ...at }}>
            {lists.map((l) => l.name).join(', ')}
          </span>,
          document.body,
        )}
    </>
  );
}

function ItemName({ item }: { item: ItemDto }) {
  return (
    <>
      {item.url ? (
        <a class="gc-item-link" href={item.url} rel="noopener noreferrer" onClick={openExternal(item.url)}>
          {item.name}
          <span class="gc-link-icon">
            <LinkIcon />
          </span>
        </a>
      ) : (
        item.name
      )}
      {item.archived && <span class="trek-muted"> ({t('closet.archived')})</span>}
    </>
  );
}

/** Archiving works offline in the own closet only; it waits in the queue there. */
const archiveGuard = (props: Props, item: ItemDto, onlineOnly: ReturnType<typeof useOnlineOnly>, cls?: string) =>
  props.isOwn ? { class: cls, onClick: () => props.onArchive(item) } : onlineOnly(() => props.onArchive(item), cls);

function ItemActions({ item, ...props }: Props & { item: ItemDto }) {
  const onlineOnly = useOnlineOnly();
  return (
    <div class="trek-cluster" style="gap:2px;flex-wrap:nowrap">
      <IconButton label={t('common.edit')} guard={onlineOnly(() => props.onEdit(item))}>
        <PencilIcon />
      </IconButton>
      <IconButton label={item.archived ? t('closet.unarchive') : t('closet.archive')} guard={archiveGuard(props, item, onlineOnly)}>
        {item.archived ? <UnarchiveIcon /> : <ArchiveIcon />}
      </IconButton>
      {props.isOwn && (
        <IconButton label={t('closet.deleteItem')} guard={onlineOnly(() => props.onDelete(item))}>
          <TrashIcon />
        </IconButton>
      )}
    </div>
  );
}

const MENU_ITEM = 'trek-btn trek-btn--ghost gc-menu-item';

/**
 * Compact layout: edit, archive and delete wait behind a "⋯" button, so a row needs no
 * line of its own for them. The menu is fixed to the window like the lists popup.
 */
function ItemMenu({ item, ...props }: Props & { item: ItemDto }) {
  const onlineOnly = useOnlineOnly();
  const [at, setAt] = useState<Anchor | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!wrap.current?.contains(target) && !menu.current?.contains(target)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      button.current?.focus();
    };
    menu.current?.querySelector('button')?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [at]);

  const toggle = (el: HTMLElement) => {
    if (at) return setAt(null);
    setAt(anchorBelow(el));
  };
  const pick = (action: () => void) => () => {
    setAt(null);
    action();
  };

  return (
    <span ref={wrap} class="gc-row-menu">
      <button
        ref={button}
        type="button"
        class="trek-btn trek-btn--ghost gc-icon-btn"
        aria-label={t('closet.itemActions', { name: item.name })}
        title={t('closet.itemActions', { name: item.name })}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => toggle(e.currentTarget)}
      >
        <MoreIcon />
      </button>
      {at &&
        // In the body: the cards' backdrop-filter would make them the frame of a fixed menu.
        createPortal(
          <div
            ref={menu}
            role="menu"
            class="trek-glass gc-menu"
            style={{ position: 'fixed', ...at }}
          >
            <button type="button" role="menuitem" {...onlineOnly(pick(() => props.onEdit(item)), MENU_ITEM)}>
              <PencilIcon />
              {t('common.edit')}
            </button>
            <button type="button" role="menuitem" {...archiveGuard({ ...props, onArchive: pick(() => props.onArchive(item)) }, item, onlineOnly, MENU_ITEM)}>
              {item.archived ? <UnarchiveIcon /> : <ArchiveIcon />}
              {item.archived ? t('closet.unarchive') : t('closet.archive')}
            </button>
            {props.isOwn && (
              <button type="button" role="menuitem" {...onlineOnly(pick(() => props.onDelete(item)), MENU_ITEM)}>
                <TrashIcon />
                {t('closet.deleteItem')}
              </button>
            )}
          </div>,
        document.body,
      )}
    </span>
  );
}

/** Whether the item is in the target list, and whether the viewer may change that. */
function targetState(item: ItemDto, props: Props) {
  const entry = item.inLists.find((l) => l.id === props.targetListId);
  const inTarget = entry !== undefined;
  return { entry, inTarget, disabled: inTarget ? !props.canRemoveFromTarget : !props.canAddToTarget };
}

/**
 * Compact layout: the target-list tick first, name and weight, product, lists and price,
 * the target quantity below (with a target list), and the item actions behind "⋯" at the end.
 */
function CategoryRows(props: Props & { items: ItemDto[] }) {
  const { items, env, canEdit, targetListId } = props;
  // Adding to the target list needs the server: the tick and quantity stay in place, blocked.
  const isOff = useOffline().connection === 'offline';
  const tickGuard = useOnlineOnly()();
  return (
    <ul class="gc-rows">
      {items.map((item) => {
        const price = item.price ? money(item.price.cents, item.price.currency, env) : '';
        const { entry, inTarget, disabled } = targetState(item, props);
        const product = [item.manufacturer, item.product].filter(Boolean).join(' / ');
        return (
          <li key={item.id} class="gc-row gc-row--item" style={item.archived ? 'opacity:0.6' : undefined}>
            {targetListId && (
              // The label widens the checkbox's tap target to the whole tick column.
              <label class="gc-row-tick">
                <input
                  type="checkbox"
                  aria-label={`${t('closet.inTargetLabel')}: ${item.name}`}
                  checked={inTarget}
                  disabled={disabled}
                  {...tickGuard}
                  onChange={(e) => props.onToggleTarget(item, e.currentTarget.checked)}
                />
              </label>
            )}
            <div class="gc-row-main">
              <div class="gc-row-line">
                <span class="gc-row-name">
                  <ItemName item={item} />
                </span>
                <span class="num">{weight(item.weightCg, env)}</span>
              </div>
              <div class="gc-row-line trek-muted">
                <span>
                  {product}
                  {product && item.inLists.length > 0 && ' · '}
                  <InLists lists={item.inLists} verbose />
                </span>
                <span class="num">{price}</span>
              </div>
              {targetListId && (
                <div class="gc-row-controls">
                  <label class="gc-row-field">
                    <span aria-hidden="true">{t('list.col.quantity')}</span>
                    <NumberField
                      value={entry?.quantity}
                      min={1}
                      max={MAX_FIELD_QUANTITY}
                      label={`${t('list.quantity')}: ${item.name}`}
                      disabled={disabled || isOff}
                      onCommit={(quantity) => props.onTargetQuantity(item, quantity)}
                    />
                  </label>
                </div>
              )}
            </div>
            {canEdit && <ItemMenu {...props} item={item} />}
          </li>
        );
      })}
    </ul>
  );
}

function CategoryTable(props: Props & { items: ItemDto[] }) {
  const { items, env, canEdit, targetListId } = props;
  const isOff = useOffline().connection === 'offline';
  const tickGuard = useOnlineOnly()();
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
            const { entry, inTarget, disabled: targetDisabled } = targetState(item, props);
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
                        {...tickGuard}
                        onChange={(e) => props.onToggleTarget(item, e.currentTarget.checked)}
                      />
                      <NumberField
                        value={entry?.quantity}
                        min={1}
                        max={MAX_FIELD_QUANTITY}
                        label={`${t('list.quantity')}: ${item.name}`}
                        disabled={targetDisabled || isOff}
                        onCommit={(quantity) => props.onTargetQuantity(item, quantity)}
                      />
                    </div>
                  </td>
                )}
                <td>
                  <ItemName item={item} />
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
                    <ItemActions {...props} item={item} />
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
