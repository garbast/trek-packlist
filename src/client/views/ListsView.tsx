import { useCallback, useEffect, useState } from 'preact/hooks';
import { call } from '../api';
import { t } from '../i18n';
import type { ListSummary } from '../../server/lists/listService';
import type { TrekContext } from '../context';
import { confirmDeleteList } from './deleteList';
import { ListCards } from './ListCards';
import { Modal } from './Modal';
import { ViewHeader } from './Navigation';

interface Props {
  ctx: TrekContext;
  onOpen(listId: string): void;
}

const errorMessage = (err: unknown): string =>
  (err as { code?: string }).code === 'forbidden' ? t('error.forbidden') : (err as Error).message;

export function ListsView({ ctx, onOpen }: Props) {
  const [lists, setLists] = useState<ListSummary[] | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const load = useCallback(async () => {
    try {
      setLists(await call<ListSummary[]>('myLists', { totals: true }));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setCreateError('');
    try {
      const { id } = await call<{ id: string }>('createList', { name: trimmed });
      setName('');
      setCreating(false);
      onOpen(id);
    } catch (err) {
      setCreateError(errorMessage(err));
    }
  };

  const duplicate = async (id: string) => {
    setError('');
    try {
      await call('duplicateList', { id });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const remove = async (list: ListSummary) => {
    setError('');
    try {
      if (await confirmDeleteList(list.id, list.name)) await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  // Lists shared with me live on the Shares page.
  const own = lists?.filter((l) => l.isOwn) ?? [];
  return (
    <div class="trek-stack">
      <ViewHeader
        title={t('view.lists')}
        action={{
          label: t('lists.new'),
          onClick: () => {
            setCreateError('');
            setCreating(true);
          },
        }}
      />
      {error && (
        <p class="trek-error" role="alert">
          {error}
        </p>
      )}
      {creating && (
        <Modal title={t('lists.newTitle')} onClose={() => setCreating(false)}>
          <form
            class="trek-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <input
              class="trek-input"
              aria-label={t('lists.newName')}
              placeholder={t('lists.newName')}
              maxLength={200}
              value={name}
              onInput={(e) => setName(e.currentTarget.value)}
            />
            {createError && (
              <p class="trek-error" role="alert">
                {createError}
              </p>
            )}
            <div class="trek-cluster">
              <button type="submit" class="trek-btn trek-btn--primary" disabled={!name.trim()}>
                {t('lists.create')}
              </button>
              <button type="button" class="trek-btn trek-btn--ghost" onClick={() => setCreating(false)}>
                {t('common.cancel')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {lists === null ? (
        <p class="trek-muted">{t('common.loading')}</p>
      ) : own.length === 0 ? (
        <p class="trek-muted">{t('lists.none')}</p>
      ) : (
        <ListCards lists={own} ctx={ctx} onOpen={onOpen} onDuplicate={(id) => void duplicate(id)} onDelete={(l) => void remove(l)} />
      )}
    </div>
  );
}
