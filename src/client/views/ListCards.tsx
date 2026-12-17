import type { ComponentChildren } from 'preact';
import { useContext, useState } from 'preact/hooks';
import type { TrekContext } from '../context';
import { money, weight } from '../format';
import { BackpackIcon, CopyIcon, MoreIcon, PencilIcon, RevokeIcon, TrashIcon, WalletIcon, WardrobeIcon } from '../icons';
import { t } from '../i18n';
import type { ClosetSummary } from '../../server/closet/closetService';
import type { ListSummary } from '../../server/lists/listService';
import { Modal } from './Modal';
import { Shell } from './Navigation';
import { useOnlineOnly } from './OfflineStatus';

interface Actions {
  onOpen(id: string): void;
  onDuplicate?(id: string): void;
  /** Only for lists the viewer owns. */
  onDelete?(list: ListSummary): void;
  /** Only for lists shared with the viewer: drops the share. */
  onLeave?(list: ListSummary): void;
}

/** A card for one share of the list: the grantee under the name, and Revoke as its only action. */
export interface GrantOf {
  granteeName: string;
  onRevoke(): void;
  busy: boolean;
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

export function ListCard({
  list,
  ctx,
  onOpen,
  onDuplicate,
  onDelete,
  onLeave,
  grant,
}: Actions & { list: ListSummary; ctx: TrekContext; grant?: GrantOf }) {
  const { compact } = useContext(Shell);
  const onlineOnly = useOnlineOnly();
  const [menu, setMenu] = useState(false);
  const open = () => onOpen(list.id);
  const remove = onDelete && list.isOwn ? () => onDelete(list) : undefined;
  const leave = onLeave && !list.isOwn ? () => onLeave(list) : undefined;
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
            {grant ? (
              <span class="gc-lc-owner">{t('shares.to', { name: grant.granteeName })}</span>
            ) : (
              !list.isOwn && <span class="gc-lc-owner">{t('lists.ownedBy', { name: list.ownerName })}</span>
            )}
          </button>
          {grant ? (
            <button
              type="button"
              aria-label={`${t('shares.revoke')}: ${grant.granteeName}`}
              title={t('shares.revoke')}
              disabled={grant.busy}
              {...guarded(grant.onRevoke, `${round} gc-lc-danger`)}
            >
              <RevokeIcon />
            </button>
          ) : compact ? (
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
              {onDuplicate && (
                <button type="button" aria-label={t('lists.duplicate')} title={t('lists.duplicate')} {...guarded(() => onDuplicate(list.id), round)}>
                  <CopyIcon />
                </button>
              )}
              <button type="button" class={round} aria-label={t('common.edit')} title={t('common.edit')} onClick={own(open)}>
                <PencilIcon />
              </button>
              {remove && (
                <button type="button" aria-label={t('common.delete')} title={t('common.delete')} {...guarded(remove, `${round} gc-lc-danger`)}>
                  <TrashIcon />
                </button>
              )}
              {leave && (
                <button type="button" aria-label={t('shares.leave')} title={t('shares.leave')} {...guarded(leave, `${round} gc-lc-danger`)}>
                  <RevokeIcon />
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
            {onDuplicate && (
              <button type="button" role="menuitem" {...onlineOnly(() => { setMenu(false); onDuplicate(list.id); }, 'gc-sheet-item')}>
                <span class="gc-sheet-icon"><CopyIcon /></span>
                {t('lists.duplicate')}
              </button>
            )}
            {remove && (
              <button type="button" role="menuitem" {...onlineOnly(() => { setMenu(false); remove(); }, 'gc-sheet-item gc-sheet-item--danger')}>
                <span class="gc-sheet-icon"><TrashIcon /></span>
                {t('common.delete')}
              </button>
            )}
            {leave && (
              <button type="button" role="menuitem" {...onlineOnly(() => { setMenu(false); leave(); }, 'gc-sheet-item gc-sheet-item--danger')}>
                <span class="gc-sheet-icon"><RevokeIcon /></span>
                {t('shares.leave')}
              </button>
            )}
          </div>
        </Modal>
      )}
    </article>
  );
}

/** One share of the own closet: the grantee under "My closet" and Revoke in the head band; a click opens the closet. */
export function ClosetGrantCard({
  granteeName,
  onOpen,
  onRevoke,
  busy,
}: {
  granteeName: string;
  onOpen(): void;
  onRevoke(): void;
  busy: boolean;
}) {
  const guard = useOnlineOnly()(onRevoke, 'trek-btn trek-btn--ghost gc-lc-action gc-lc-danger');
  const title = t('view.closet');
  return (
    <article class="gc-list-card gc-list-card--own" aria-label={title}>
      <div role="presentation" class="gc-lc-inner" onClick={onOpen}>
        <div class="gc-lc-head gc-lc-head--alone">
          <span class="gc-lc-icon" aria-hidden="true">
            <WardrobeIcon />
          </span>
          <button
            type="button"
            class="gc-lc-title"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
          >
            <span class="gc-lc-name">{title}</span>
            <span class="gc-lc-owner">{t('shares.to', { name: granteeName })}</span>
          </button>
          <button
            type="button"
            aria-label={`${t('shares.revoke')}: ${granteeName}`}
            title={t('shares.revoke')}
            disabled={busy}
            {...guard}
            onClick={(e: Event) => {
              e.stopPropagation();
              guard.onClick(e);
            }}
          >
            <RevokeIcon />
          </button>
        </div>
      </div>
    </article>
  );
}

/** A closet shared with me, in indigo like the shared lists: the owner, the access, Edit to open it and Remove. */
export function SharedClosetCard({ closet, onOpen, onLeave }: { closet: ClosetSummary; onOpen(): void; onLeave(): void }) {
  const title = t('closet.owner', { name: closet.ownerName });
  const guard = useOnlineOnly()(onLeave, 'trek-btn trek-btn--ghost gc-lc-action gc-lc-danger');
  const stop = (e: Event) => {
    e.stopPropagation();
    onOpen();
  };
  return (
    <article class="gc-list-card gc-list-card--shared" aria-label={title}>
      <div role="presentation" class="gc-lc-inner" onClick={onOpen}>
        <div class="gc-lc-head">
          <span class="gc-lc-icon" aria-hidden="true">
            <WardrobeIcon />
          </span>
          <button type="button" class="gc-lc-title" onClick={stop}>
            <span class="gc-lc-name">{title}</span>
          </button>
          <button type="button" class="trek-btn trek-btn--ghost gc-lc-action" aria-label={t('common.edit')} title={t('common.edit')} onClick={stop}>
            <PencilIcon />
          </button>
          <button
            type="button"
            aria-label={t('shares.leave')}
            title={t('shares.leave')}
            {...guard}
            onClick={(e: Event) => {
              e.stopPropagation();
              guard.onClick(e);
            }}
          >
            <RevokeIcon />
          </button>
        </div>
        <div class="gc-lc-body">
          <div class="gc-lc-row">
            <div class="gc-lc-field">
              <div class="gc-lc-label">{t('shares.access')}</div>
              <div class="gc-lc-box">{closet.canEdit ? t('shares.accessEdit') : t('shares.accessRead')}</div>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}
