import { useCallback, useEffect, useState } from 'preact/hooks';
import { call } from '../api';
import { t } from '../i18n';
import type { ListSummary } from '../../server/lists/listService';

interface Props {
  onOpen(listId: string): void;
}

const errorMessage = (err: unknown): string =>
  (err as { code?: string }).code === 'forbidden' ? t('error.forbidden') : (err as Error).message;

function Section({
  title,
  lists,
  onOpen,
  onDuplicate,
}: {
  title: string;
  lists: ListSummary[];
  onOpen(id: string): void;
  onDuplicate(id: string): void;
}) {
  return (
    <section class="trek-stack">
      <h2 class="trek-subtitle">{title}</h2>
      {lists.length === 0 ? (
        <p class="trek-muted">{t('lists.none')}</p>
      ) : (
        <ul class="trek-stack" style="list-style:none;margin:0;padding:0">
          {lists.map((l) => (
            <li key={l.id} class="trek-cluster">
              <span style="flex:1">
                {l.name}
                {!l.isOwn && <span class="trek-muted"> {t('lists.ownedBy', { name: l.ownerName })}</span>}
              </span>
              <span class="trek-muted">{t('lists.entryCount', { count: l.entryCount })}</span>
              <button type="button" class="trek-btn trek-btn--secondary" onClick={() => onOpen(l.id)}>
                {t('common.open')}
              </button>
              <button type="button" class="trek-btn trek-btn--ghost" onClick={() => onDuplicate(l.id)}>
                {t('lists.duplicate')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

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
        <>
          <Section title={t('lists.mine')} lists={lists.filter((l) => l.isOwn)} onOpen={onOpen} onDuplicate={duplicate} />
          <Section title={t('lists.shared')} lists={lists.filter((l) => !l.isOwn)} onOpen={onOpen} onDuplicate={duplicate} />
        </>
      ) : (
        <p class="trek-muted">{t('common.loading')}</p>
      )}
    </div>
  );
}
