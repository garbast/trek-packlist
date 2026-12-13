// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { ItemTable } from '../../src/client/views/closet/ItemTable';
import type { ItemDto } from '../../src/server/closet/closetService';

const env = normalizeContext({ userId: '1', locale: 'en-US', formats: { currency: 'EUR' } } as never).format;

const item = (id: string, name: string, categoryId: string | null, over: Partial<ItemDto> = {}): ItemDto => ({
  id,
  closetId: 'c1',
  categoryId,
  name,
  manufacturer: null,
  product: null,
  weightCg: 1000,
  price: null,
  url: null,
  description: null,
  archived: false,
  inLists: [],
  ...over,
});

const categories = [
  { id: 'k2', name: 'Shelter', sortOrder: 0 },
  { id: 'k1', name: 'Clothing', sortOrder: 1 },
  { id: 'k3', name: 'Empty', sortOrder: 2 },
];
const items = [item('a', 'Buff', 'k1'), item('b', 'Hat', null), item('c', 'Tent', 'k2'), item('d', 'Jacket', 'k1')];

const renderTable = (over: Partial<Parameters<typeof ItemTable>[0]> = {}) =>
  render(
    <ItemTable
      items={items}
      categories={categories}
      env={env}
      canEdit
      isOwn
      targetListId=""
      canAddToTarget={false}
      canRemoveFromTarget={false}
      onToggleTarget={vi.fn()}
      onEdit={vi.fn()}
      onArchive={vi.fn()}
      onDelete={vi.fn()}
      {...over}
    />,
  );

afterEach(cleanup);

describe('ItemTable', () => {
  it('groups items into one card per category in category order, uncategorized last', () => {
    renderTable();
    const cards = screen.getAllByRole('region');
    expect(cards.map((c) => within(c).getByRole('heading').textContent)).toEqual(['Shelter', 'Clothing', 'Uncategorized']);
    const names = (card: HTMLElement) => within(card).getAllByRole('row').slice(1).map((r) => r.querySelector('td')!.textContent);
    expect(names(cards[1]!)).toEqual(['Buff', 'Jacket']);
    expect(screen.queryByRole('columnheader', { name: 'Category' })).toBeNull();
  });

  it('gives every card table the same fixed column layout', () => {
    const { container } = renderTable({ targetListId: 'l1' });
    const layouts = [...container.querySelectorAll('table')].map((table) =>
      [...table.querySelectorAll('colgroup > col')].map((col) => col.className).join(' '),
    );
    expect(layouts).toHaveLength(3);
    expect(new Set(layouts).size).toBe(1);
    expect(layouts[0]).toContain('col-target');
  });

  it('shows the row actions as icon buttons with accessible names', () => {
    renderTable({ items: [item('a', 'Buff', 'k1', { archived: true })] });
    for (const name of ['Edit', 'Unarchive', 'Delete item']) {
      const button = screen.getByRole('button', { name });
      expect(button.getAttribute('title')).toBe(name);
      expect(button.querySelector('svg')).not.toBeNull();
      expect(button.textContent).toBe('');
    }
  });
});
