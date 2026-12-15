import { useCallback, useEffect, useState } from 'preact/hooks';
import { call } from '../api';
import { t } from '../i18n';
import type { ListSummary } from '../../server/lists/listService';
import { Card } from './Card';
import { ListTable } from './ListTable';

interface Props {
  onOpen(listId: string): void;
}

const errorMessage = (err: unknown): string =>
  (err as { code?: string }).code === 'forbidden' ? t('error.forbidden') : (err as Error).message;

export function ListsView({ onOpen }: Props) {
  const [lists, setLists] = useState<ListSummary[] | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setLists(await call<ListSummary[]>('myLists', {}));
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
    setError('');
    try {
      const { id } = await call<{ id: string }>('createList', { name: trimmed });
      setName('');
      onOpen(id);
    } catch (err) {
      setError(errorMessage(err));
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

  // Lists shared with me live on the Shares page.
  const own = lists?.filter((l) => l.isOwn) ?? [];
  return (
    <div class="trek-stack">
      <h1 class="trek-title">{t('view.lists')}</h1>
      {error && (
        <p class="trek-error" role="alert">
          {error}
        </p>
      )}
      <form
        class="trek-cluster"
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
        <button type="submit" class="trek-btn trek-btn--primary" disabled={!name.trim()}>
          {t('lists.create')}
        </button>
      </form>
      {lists ? (
        <Card title={t('lists.mine')}>
          {own.length === 0 ? (
            <p class="trek-muted">{t('lists.none')}</p>
          ) : (
            <ListTable lists={own} onOpen={onOpen} onDuplicate={duplicate} />
          )}
        </Card>
      ) : (
        <p class="trek-muted">{t('common.loading')}</p>
      )}
    </div>
  );
}
