import type { ComponentChildren } from 'preact';
import { useContext, useState } from 'preact/hooks';
import type { TrekContext } from '../context';
import { money, weight } from '../format';
import { BackpackIcon, CopyIcon, MoreIcon, PencilIcon, TrashIcon, WalletIcon } from '../icons';
import { t } from '../i18n';
import type { ListSummary } from '../../server/lists/listService';
import { Modal } from './Modal';
import { Shell } from './Navigation';
import { useOnlineOnly } from './OfflineStatus';

interface Actions {
  onOpen(id: string): void;
  onDuplicate(id: string): void;
  /** Only for lists the viewer owns. */
  onDelete?(list: ListSummary): void;
}

/** Lists as a grid of cards, like the bookings of a trip. */
export function ListCards({ lists, ctx, ...actions }: Actions & { lists: ListSummary[]; ctx: TrekContext }) {
  return (
    <ul class="gc-list-cards">
      {lists.map((list) => (
        <li key={list.id}>
          <ListCard list={list} ctx={ctx} {...actions} />
        </li>
      ))}
    </ul>
  );
}

function Field({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div class="gc-lc-field">
      <div class="gc-lc-label">{label}</div>
      <div class="gc-lc-box num">{children}</div>
    </div>
  );
}

function ListCard({ list, ctx, onOpen, onDuplicate, onDelete }: Actions & { list: ListSummary; ctx: TrekContext }) {
  const { compact } = useContext(Shell);
  const onlineOnly = useOnlineOnly();
  const [menu, setMenu] = useState(false);
  const open = () => onOpen(list.id);
  const remove = onDelete && list.isOwn ? () => onDelete(list) : undefined;
  const { totals } = list;
  const prices = totals ? (totals.price.converted ? [totals.price.converted] : totals.price.perCurrency) : [];
  const hasPrices = (totals?.price.perCurrency.length ?? 0) > 0;
  // The action buttons sit inside the card's click area, so they keep the click to themselves.
  const own = (action: () => void) => (e: Event) => {
    e.stopPropagation();
    action();
  };
  const guarded = (action: () => void, cls: string) => {
    const props = onlineOnly(action, cls);
    return { ...props, onClick: (e: Event) => { e.stopPropagation(); props.onClick(e); } };
  };
  const round = 'trek-btn trek-btn--ghost gc-lc-action';

  return (
    <article class={list.isOwn ? 'gc-list-card gc-list-card--own' : 'gc-list-card gc-list-card--shared'} aria-label={list.name}>
      <div role="presentation" class="gc-lc-inner" onClick={open}>
        <div class="gc-lc-head">
          <span class="gc-lc-icon" aria-hidden="true">
            <BackpackIcon />
          </span>
          <button type="button" class="gc-lc-title" onClick={own(open)}>
            <span class="gc-lc-name">{list.name}</span>
            {!list.isOwn && <span class="gc-lc-owner">{t('lists.ownedBy', { name: list.ownerName })}</span>}
          </button>
          {compact ? (
            <button
              type="button"
              class={round}
              aria-label={t('lists.card.actions', { name: list.name })}
              title={t('lists.card.actions', { name: list.name })}
              aria-haspopup="dialog"
              onClick={own(() => setMenu(true))}
            >
              <MoreIcon />
            </button>
          ) : (
            <>
              <button type="button" aria-label={t('lists.duplicate')} title={t('lists.duplicate')} {...guarded(() => onDuplicate(list.id), round)}>
                <CopyIcon />
              </button>
              <button type="button" class={round} aria-label={t('common.edit')} title={t('common.edit')} onClick={own(open)}>
                <PencilIcon />
              </button>
              {remove && (
                <button type="button" aria-label={t('common.delete')} title={t('common.delete')} {...guarded(remove, `${round} gc-lc-danger`)}>
                  <TrashIcon />
                </button>
              )}
            </>
          )}
        </div>
        <div class="gc-lc-body">
          {totals && (
            <>
              <div class="gc-lc-row">
                <Field label={t('lists.card.total')}>{weight(totals.weightCg, ctx.format)}</Field>
                <Field label={t('lists.card.pack')}>{weight(totals.packCg, ctx.format)}</Field>
              </div>
              <div class="gc-lc-row">
                <Field label={t('lists.card.items')}>{totals.itemCount}</Field>
              </div>
              {hasPrices && (
                <div class="gc-lc-prices">
                  {prices.map((m) => (
                    <span key={m.currency} class="gc-lc-price num" title={t('lists.card.value')}>
                      <WalletIcon />
                      {money(m.cents, m.currency, ctx.format)}
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {menu && (
        <Modal title={list.name} onClose={() => setMenu(false)}>
          <div class="gc-sheet-menu" role="menu">
            <button type="button" role="menuitem" class="gc-sheet-item" onClick={() => { setMenu(false); open(); }}>
              <span class="gc-sheet-icon"><PencilIcon /></span>
              {t('common.edit')}
            </button>
            <button type="button" role="menuitem" {...onlineOnly(() => { setMenu(false); onDuplicate(list.id); }, 'gc-sheet-item')}>
              <span class="gc-sheet-icon"><CopyIcon /></span>
              {t('lists.duplicate')}
            </button>
            {remove && (
              <button type="button" role="menuitem" {...onlineOnly(() => { setMenu(false); remove(); }, 'gc-sheet-item gc-sheet-item--danger')}>
                <span class="gc-sheet-icon"><TrashIcon /></span>
                {t('common.delete')}
              </button>
            )}
          </div>
        </Modal>
      )}
    </article>
  );
}
