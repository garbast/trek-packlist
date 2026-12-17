import { call } from '../api';
import { t } from '../i18n';
import type { ListUsage } from '../../server/lists/listService';

/**
 * Asks with the trips the list is assigned in, then deletes it. Resolves to whether it
 * was deleted; a failed request rejects, a forbidden one with the owner-only message.
 */
export async function confirmDeleteList(listId: string, name: string): Promise<boolean> {
  try {
    const usage = await call<ListUsage>('listUsage', { listId });
    const lines = [t('list.deleteMessage', { name })];
    if (usage.visibleTrips.length > 0) {
      lines.push(t('list.deleteTrips'));
      for (const trip of usage.visibleTrips) {
        lines.push(`- ${t('list.deleteTripLine', { title: trip.title, members: trip.members.join(', ') })}`);
      }
    }
    if (usage.otherTripCount > 0) lines.push(t('list.deleteOthers', { count: usage.otherTripCount }));
    const ok = await trek.confirm({
      message: lines.join('\n'),
      confirmLabel: t('common.delete'),
      cancelLabel: t('common.cancel'),
      danger: true,
    });
    if (!ok) return false;
    await call('deleteList', { listId });
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === 'forbidden') throw new Error(t('list.deleteForbidden'));
    throw err;
  }
}
