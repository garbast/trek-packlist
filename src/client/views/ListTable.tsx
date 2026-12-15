import { CopyIcon, IconButton, PencilIcon } from '../icons';
import { t } from '../i18n';
import type { ListSummary } from '../../server/lists/listService';

/** Lists as table rows: name (with the owner for someone else's list), entry count and actions. */
export function ListTable({
  lists,
  onOpen,
  onDuplicate,
}: {
  lists: ListSummary[];
  onOpen(id: string): void;
  onDuplicate(id: string): void;
}) {
  return (
    <div class="gc-table-wrap">
      <table class="trek-table gc-table gc-table--lists">
        <colgroup>
          <col />
          <col class="col-entries" />
          <col class="col-list-actions" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{t('lists.col.name')}</th>
            <th scope="col" class="num">
              {t('lists.col.entries')}
            </th>
            <th scope="col">{t('lists.col.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {lists.map((l) => (
            <tr key={l.id}>
              <td>
                {l.name}
                {!l.isOwn && <span class="trek-muted"> {t('lists.ownedBy', { name: l.ownerName })}</span>}
              </td>
              <td class="num">{l.entryCount}</td>
              <td>
                <div class="trek-cluster" style="gap:2px">
                  <IconButton label={t('common.open')} onClick={() => onOpen(l.id)}>
                    <PencilIcon />
                  </IconButton>
                  <IconButton label={t('lists.duplicate')} onClick={() => onDuplicate(l.id)}>
                    <CopyIcon />
                  </IconButton>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
