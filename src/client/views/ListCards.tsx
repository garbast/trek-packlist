import type { ComponentChildren, FunctionComponent } from 'preact';
import { useContext, useState } from 'preact/hooks';
import type { TrekContext } from '../context';
import { money, weight } from '../format';
import { BackpackIcon, CopyIcon, MoreIcon, PencilIcon, RevokeIcon, TrashIcon, WalletIcon, WardrobeIcon } from '../icons';
import { t } from '../i18n';
import type { ClosetSummary } from '../../server/closet/closetService';
import type { ListSummary } from '../../server/lists/listService';
import type { PriceTotals } from '../../shared/types';
import { Modal } from './Modal';
import { Shell } from './Navigation';
import { useOnlineOnly } from './OfflineStatus';

/** An action in a card's head band. */
export interface CardAction {
  label: string;
  /** Accessible name when the label alone is not enough (Revoke: anna). */
  name?: string;
  icon: FunctionComponent;
  onClick(): void;
  danger?: boolean;
  /** Needs the server: blocked with a hint while offline. */
  online?: boolean;
  disabled?: boolean;
}

/** On a phone, more actions than this wait behind "⋯" in a sheet. */
const DIRECT_ON_PHONE = 2;

/**
 * The card all lists and shares are drawn with, like the bookings of a trip: a head band
 * tinted pink (own) or indigo (shared) with an icon, the title (and a subtitle), and the
 * actions (in the same order on the desktop and in the phone's sheet); then the body. A
 * click anywhere but on an action opens what the card shows.
 */
function CardShell({
  shared,
  icon: Icon,
  title,
  subtitle,
  actions,
  onOpen,
  children,
}: {
  shared: boolean;
  icon: FunctionComponent;
  title: string;
  subtitle?: string;
  actions: CardAction[];
  onOpen(): void;
  children?: ComponentChildren;
}) {
  const { compact } = useContext(Shell);
  const onlineOnly = useOnlineOnly();
  const [sheet, setSheet] = useState(false);
  // The actions sit inside the card's click area, so they keep the click to themselves.
  const stop = (action: (e: Event) => void) => (e: Event) => {
    e.stopPropagation();
    action(e);
  };
  const props = (a: CardAction, cls: string) => {
    const guard = a.online ? onlineOnly(a.onClick, cls) : { class: cls, onClick: () => a.onClick() };
    return { ...guard, onClick: stop(guard.onClick) };
  };
  const round = (a: CardAction) => `trek-btn trek-btn--ghost gc-lc-action${a.danger ? ' gc-lc-danger' : ''}`;
  const behindMenu = compact && actions.length > DIRECT_ON_PHONE;

  return (
    <article class={shared ? 'gc-list-card gc-list-card--shared' : 'gc-list-card gc-list-card--own'} aria-label={title}>
      <div role="presentation" class="gc-lc-inner" onClick={onOpen}>
        <div class={children ? 'gc-lc-head' : 'gc-lc-head gc-lc-head--alone'}>
          <span class="gc-lc-icon" aria-hidden="true">
            <Icon />
          </span>
          <button type="button" class="gc-lc-title" onClick={stop(onOpen)}>
            <span class="gc-lc-name">{title}</span>
            {/* The space keeps title and subtitle apart in the button's accessible name. */}
            {subtitle && ' '}
            {subtitle && <span class="gc-lc-owner">{subtitle}</span>}
          </button>
          {behindMenu ? (
            <button
              type="button"
              class="trek-btn trek-btn--ghost gc-lc-action"
              aria-label={t('lists.card.actions', { name: title })}
              title={t('lists.card.actions', { name: title })}
              aria-haspopup="dialog"
              onClick={stop(() => setSheet(true))}
            >
              <MoreIcon />
            </button>
          ) : (
            actions.map((a) => (
              <button key={a.label} type="button" aria-label={a.name ?? a.label} title={a.label} disabled={a.disabled} {...props(a, round(a))}>
                <a.icon />
              </button>
            ))
          )}
        </div>
        {children && <div class="gc-lc-body">{children}</div>}
      </div>
      {sheet && (
        <Modal title={title} onClose={() => setSheet(false)}>
          <div class="gc-sheet-menu" role="menu">
            {actions.map((a) => {
              const cls = a.danger ? 'gc-sheet-item gc-sheet-item--danger' : 'gc-sheet-item';
              const act = { ...a, onClick: () => { setSheet(false); a.onClick(); } };
              return (
                <button key={a.label} type="button" role="menuitem" disabled={a.disabled} {...props(act, cls)}>
                  <span class="gc-sheet-icon">
                    <a.icon />
                  </span>
                  {a.label}
                </button>
              );
            })}
          </div>
        </Modal>
      )}
    </article>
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

/** The value as a badge at the bottom right, like a booking's price; nothing without prices. */
function Value({ price, ctx }: { price: PriceTotals; ctx: TrekContext }) {
  if (price.perCurrency.length === 0) return null;
  const amounts = price.converted ? [price.converted] : price.perCurrency;
  return (
    <div class="gc-lc-prices">
      {amounts.map((m) => (
        <span key={m.currency} class="gc-lc-price num" title={t('lists.card.value')}>
          <WalletIcon />
          {money(m.cents, m.currency, ctx.format)}
        </span>
      ))}
    </div>
  );
}

interface ListActions {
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

/** Lists as a grid of cards. */
export function ListCards({ lists, ctx, ...actions }: ListActions & { lists: ListSummary[]; ctx: TrekContext }) {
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

export function ListCard({
  list,
  ctx,
  onOpen,
  onDuplicate,
  onDelete,
  onLeave,
  grant,
}: ListActions & { list: ListSummary; ctx: TrekContext; grant?: GrantOf }) {
  const open = () => onOpen(list.id);
  const actions: CardAction[] = [];
  if (grant) {
    actions.push({
      label: t('shares.revoke'),
      name: `${t('shares.revoke')}: ${grant.granteeName}`,
      icon: RevokeIcon,
      onClick: grant.onRevoke,
      danger: true,
      online: true,
      disabled: grant.busy,
    });
  } else {
    actions.push({ label: t('common.edit'), icon: PencilIcon, onClick: open });
    if (onDuplicate) actions.unshift({ label: t('lists.duplicate'), icon: CopyIcon, onClick: () => onDuplicate(list.id), online: true });
    if (onDelete && list.isOwn) actions.push({ label: t('common.delete'), icon: TrashIcon, onClick: () => onDelete(list), danger: true, online: true });
    if (onLeave && !list.isOwn) actions.push({ label: t('shares.leave'), icon: RevokeIcon, onClick: () => onLeave(list), danger: true, online: true });
  }
  const subtitle = grant
    ? t('shares.to', { name: grant.granteeName })
    : list.isOwn
      ? undefined
      : t('lists.ownedBy', { name: list.ownerName });
  const { totals } = list;

  return (
    <CardShell shared={!list.isOwn} icon={BackpackIcon} title={list.name} subtitle={subtitle} actions={actions} onOpen={open}>
      {totals && (
        <>
          <div class="gc-lc-row">
            <Field label={t('lists.card.total')}>{weight(totals.weightCg, ctx.format)}</Field>
            <Field label={t('lists.card.pack')}>{weight(totals.packCg, ctx.format)}</Field>
          </div>
          <div class="gc-lc-row">
            <Field label={t('lists.card.items')}>{totals.itemCount}</Field>
          </div>
          <Value price={totals.price} ctx={ctx} />
        </>
      )}
    </CardShell>
  );
}

/** One share of the own closet: the grantee under "My closet" and Revoke in the head band. */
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
  const revoke: CardAction = {
    label: t('shares.revoke'),
    name: `${t('shares.revoke')}: ${granteeName}`,
    icon: RevokeIcon,
    onClick: onRevoke,
    danger: true,
    online: true,
    disabled: busy,
  };
  return (
    <CardShell
      shared={false}
      icon={WardrobeIcon}
      title={t('view.closet')}
      subtitle={t('shares.to', { name: granteeName })}
      actions={[revoke]}
      onOpen={onOpen}
    />
  );
}

/** A closet shared with me, in indigo like the shared lists: its weight, item count and value, Edit and Remove. */
export function SharedClosetCard({
  closet,
  ctx,
  onOpen,
  onLeave,
}: {
  closet: ClosetSummary;
  ctx: TrekContext;
  onOpen(): void;
  onLeave(): void;
}) {
  const actions: CardAction[] = [
    { label: t('common.edit'), icon: PencilIcon, onClick: onOpen },
    { label: t('shares.leave'), icon: RevokeIcon, onClick: onLeave, danger: true, online: true },
  ];
  const { totals } = closet;
  return (
    <CardShell shared icon={WardrobeIcon} title={t('closet.owner', { name: closet.ownerName })} actions={actions} onOpen={onOpen}>
      {totals && (
        <>
          <div class="gc-lc-row">
            <Field label={t('lists.card.total')}>{weight(totals.weightCg, ctx.format)}</Field>
            <Field label={t('lists.card.items')}>{totals.itemCount}</Field>
          </div>
          <Value price={totals.price} ctx={ctx} />
        </>
      )}
    </CardShell>
  );
}
