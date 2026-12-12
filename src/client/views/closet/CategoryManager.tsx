import { useState } from 'preact/hooks';
import { call } from '../../api';
import { t } from '../../i18n';
import type { CategoryDto } from '../../../server/closet/closetService';

interface Props {
  closetId: string;
  categories: CategoryDto[];
  canEdit: boolean;
  /** Reloads the closet after a change. */
  onChanged(): void;
  onError(message: string): void;
}

function messageFor(err: unknown): string {
  const code = (err as { code?: string }).code;
  if (code === 'conflict') return t('category.exists');
  if (code === 'forbidden') return t('closet.forbidden');
  return (err as Error).message;
}

export function CategoryManager({ closetId, categories, canEdit, onChanged, onError }: Props) {
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
      onChanged();
    } catch (err) {
      onError(messageFor(err));
    }
  };

  const reorder = (from: number, to: number) => {
    if (from === to || to < 0 || to >= categories.length) return;
    const ids = categories.map((c) => c.id);
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved!);
    return run(() => call('reorderCategories', { closetId, orderedIds: ids }));
  };

  const add = (event: Event) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setNewName('');
    return run(() => call('saveCategory', { closetId, name }));
  };

  const rename = (event: Event) => {
    event.preventDefault();
    if (!editing) return;
    const { id, name } = editing;
    setEditing(null);
    if (!name.trim()) return;
    return run(() => call('saveCategory', { closetId, id, name: name.trim() }));
  };

  const remove = async (category: CategoryDto) => {
    const ok = await trek.confirm({
      message: t('category.deleteConfirm', { name: category.name }),
      confirmLabel: t('common.delete'),
      cancelLabel: t('common.cancel'),
      danger: true,
    });
    if (ok) await run(() => call('deleteCategory', { id: category.id }));
  };

  return (
    <section class="trek-glass trek-stack" style="padding:12px" aria-label={t('category.title')}>
      <h2 class="trek-subtitle">{t('category.title')}</h2>
      <ul class="trek-stack" style="list-style:none;margin:0;padding:0">
        {categories.map((category, index) => (
          <li
            key={category.id}
            class="trek-cluster"
            draggable={canEdit}
            onDragStart={() => setDragId(category.id)}
            onDragOver={(e) => canEdit && e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const from = categories.findIndex((c) => c.id === dragId);
              setDragId(null);
              if (from >= 0) void reorder(from, index);
            }}
            onDragEnd={() => setDragId(null)}
          >
            {editing?.id === category.id ? (
              <form class="trek-cluster" onSubmit={rename}>
                <input
                  class="trek-input"
                  aria-label={t('category.name')}
                  value={editing.name}
                  maxLength={200}
                  onInput={(e) => setEditing({ id: category.id, name: e.currentTarget.value })}
                />
                <button type="submit" class="trek-btn trek-btn--primary">
                  {t('common.save')}
                </button>
                <button type="button" class="trek-btn trek-btn--ghost" onClick={() => setEditing(null)}>
                  {t('common.cancel')}
                </button>
              </form>
            ) : (
              <>
                <span style="flex:1">{category.name}</span>
                {canEdit && (
                  <>
                    <button
                      type="button"
                      class="trek-btn trek-btn--ghost"
                      aria-label={`${t('category.moveUp')}: ${category.name}`}
                      disabled={index === 0}
                      onClick={() => reorder(index, index - 1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      class="trek-btn trek-btn--ghost"
                      aria-label={`${t('category.moveDown')}: ${category.name}`}
                      disabled={index === categories.length - 1}
                      onClick={() => reorder(index, index + 1)}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      class="trek-btn trek-btn--ghost"
                      aria-label={`${t('category.rename')}: ${category.name}`}
                      onClick={() => setEditing({ id: category.id, name: category.name })}
                    >
                      {t('category.rename')}
                    </button>
                    <button
                      type="button"
                      class="trek-btn trek-btn--ghost"
                      aria-label={`${t('category.delete')}: ${category.name}`}
                      onClick={() => remove(category)}
                    >
                      {t('common.delete')}
                    </button>
                  </>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <form class="trek-cluster" onSubmit={add}>
          <input
            class="trek-input"
            aria-label={t('category.name')}
            value={newName}
            maxLength={200}
            onInput={(e) => setNewName(e.currentTarget.value)}
          />
          <button type="submit" class="trek-btn trek-btn--secondary">
            {t('category.add')}
          </button>
        </form>
      )}
    </section>
  );
}
