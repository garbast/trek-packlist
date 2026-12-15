// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { ItemTable } from '../../src/client/views/closet/ItemTable';
import type { ClosetGroup, ItemDto } from '../../src/server/closet/closetService';

/** A real change event: Testing Library turns fireEvent.change into input once preact/compat is loaded. */
const nativeChange = (field: HTMLElement, value: string) => {
  (field as HTMLInputElement).value = value;
  field.dispatchEvent(new Event('change', { bubbles: true }));
};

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
const group = (categoryId: string | null, items: ItemDto[], over: Partial<ClosetGroup> = {}): ClosetGroup => ({
  categoryId,
  total: items.length,
  offset: 0,
  items,
  ...over,
});
const groups = [
  group('k2', [item('c', 'Tent', 'k2')]),
  group('k1', [item('a', 'Buff', 'k1'), item('d', 'Jacket', 'k1')]),
  group(null, [item('b', 'Hat', null)]),
];

const renderTable = (over: Partial<Parameters<typeof ItemTable>[0]> = {}) =>
  render(
    <ItemTable
      groups={groups}
      categories={categories}
      pageSize={50}
      onPage={vi.fn()}
      env={env}
      canEdit
      isOwn
      targetListId=""
      canAddToTarget={false}
      canRemoveFromTarget={false}
      onToggleTarget={vi.fn()}
      onTargetQuantity={vi.fn()}
      onEdit={vi.fn()}
      onArchive={vi.fn()}
      onDelete={vi.fn()}
      compact={false}
      collapsed={new Set()}
      onCollapse={vi.fn()}
      {...over}
    />,
  );

afterEach(cleanup);

describe('ItemTable', () => {
  it('renders one card per group with the category name as heading, uncategorized last', () => {
    renderTable();
    const cards = screen.getAllByRole('region');
    expect(cards.map((c) => within(c).getByRole('heading', { level: 3 }).textContent)).toEqual([
      'Shelter',
      'Clothing',
      'Uncategorized',
    ]);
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
    renderTable({ groups: [group('k1', [item('a', 'Buff', 'k1', { archived: true })])] });
    for (const name of ['Edit', 'Unarchive', 'Delete item']) {
      const button = screen.getByRole('button', { name });
      expect(button.getAttribute('title')).toBe(name);
      expect(button.querySelector('svg')).not.toBeNull();
      expect(button.textContent).toBe('');
    }
  });

  it('heads the target column "added"', () => {
    renderTable({ targetListId: 'l1' });
    expect(screen.getAllByRole('columnheader', { name: 'added' })).toHaveLength(3);
    expect(screen.getByRole('checkbox', { name: 'In target list: Tent' })).toBeTruthy();
  });

  it('pages a card on its own', () => {
    const onPage = vi.fn();
    const many = group('k1', [item('a', 'Buff', 'k1')], { total: 120, offset: 50 });
    renderTable({ groups: [group('k2', [item('c', 'Tent', 'k2')]), many], onPage });
    const card = screen.getByRole('region', { name: 'Clothing' });
    expect(within(card).getByText('51–100 of 120')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Previous' }));
    expect(onPage).toHaveBeenLastCalledWith('k1', 0);
    fireEvent.click(within(card).getByRole('button', { name: 'Next' }));
    expect(onPage).toHaveBeenLastCalledWith('k1', 100);
    expect(within(screen.getByRole('region', { name: 'Shelter' })).queryByRole('button', { name: 'Next' })).toBeNull();
  });

  it('shows how many lists hold an item and names them only on click', () => {
    const lists = [
      { id: 'l1', name: 'Alps', quantity: 1 },
      { id: 'l2', name: 'Coast', quantity: 1 },
    ];
    renderTable({ groups: [group('k1', [item('a', 'Buff', 'k1', { inLists: lists }), item('d', 'Jacket', 'k1')])] });
    const count = screen.getByRole('button', { name: 'In 2 lists' });
    expect(count.textContent).toBe('2');
    expect(screen.queryByText('Alps, Coast')).toBeNull();
    fireEvent.click(count);
    expect(screen.getByRole('tooltip').textContent).toBe('Alps, Coast');
    expect(count.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(count);
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(screen.queryByRole('button', { name: /^In 0 lists$/ })).toBeNull();
  });

  // Narrow windows scroll a card's table sideways instead of squeezing the name column.
  it('puts every card table into a horizontal scroll container', () => {
    const { container } = renderTable({ targetListId: 'l1' });
    const tables = [...container.querySelectorAll('table')];
    expect(tables).toHaveLength(3);
    for (const table of tables) {
      expect(table.parentElement?.classList.contains('gc-table-wrap')).toBe(true);
      expect(table.classList.contains('gc-table--closet')).toBe(true);
    }
  });

  it('positions the lists popup at the window, so the scroll container cannot clip it', () => {
    renderTable({ groups: [group('k1', [item('a', 'Buff', 'k1', { inLists: [{ id: 'l1', name: 'Alps', quantity: 1 }] })])] });
    fireEvent.click(screen.getByRole('button', { name: 'In 1 list' }));
    expect(screen.getByRole('tooltip').style.position).toBe('fixed');
    fireEvent.scroll(window);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('collapses a card by its title and keeps the item count in the header', () => {
    const onCollapse = vi.fn();
    const { rerender } = renderTable({ onCollapse });
    const toggle = screen.getByRole('button', { name: 'Clothing' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(within(screen.getByRole('region', { name: 'Clothing' })).getByLabelText('2 items').textContent).toBe('2');
    fireEvent.click(toggle);
    expect(onCollapse).toHaveBeenCalledWith('k1', true);

    rerender(
      <ItemTable
        groups={groups}
        categories={categories}
        pageSize={50}
        onPage={vi.fn()}
        env={env}
        canEdit
        isOwn
        targetListId=""
        canAddToTarget={false}
        canRemoveFromTarget={false}
        onToggleTarget={vi.fn()}
        onTargetQuantity={vi.fn()}
        onEdit={vi.fn()}
        onArchive={vi.fn()}
        onDelete={vi.fn()}
        compact={false}
        collapsed={new Set(['k1'])}
        onCollapse={onCollapse}
      />,
    );
    expect(screen.getByRole('button', { name: 'Clothing' }).getAttribute('aria-expanded')).toBe('false');
    // Hidden content leaves the accessibility tree; the other cards stay open.
    expect(within(screen.getByRole('region', { name: 'Clothing' })).queryAllByRole('row')).toHaveLength(0);
    expect(within(screen.getByRole('region', { name: 'Shelter' })).getAllByRole('row').length).toBeGreaterThan(0);
  });

  it('links an item with a URL by its name, a chain icon after it, in both layouts', () => {
    const linked = [group('k2', [item('c', 'Tent', 'k2', { url: 'https://example.com/tent' })])];
    for (const compact of [false, true]) {
      renderTable({ groups: linked, compact });
      const link = screen.getByRole('link', { name: 'Tent' });
      expect(link.classList.contains('gc-item-link')).toBe(true);
      const icon = link.querySelector('.gc-link-icon svg')!;
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      expect(link.lastElementChild!.contains(icon)).toBe(true);
      cleanup();
    }
  });

  describe('in the compact layout', () => {
    const tickable = {
      compact: true,
      targetListId: 'l1',
      canAddToTarget: true,
      canRemoveFromTarget: true,
    };

    it('renders rows instead of tables, the target tick first', () => {
      const { container } = renderTable(tickable);
      expect(container.querySelector('table')).toBeNull();
      const row = screen.getByText('Tent').closest('li')!;
      expect(row.firstElementChild!.querySelector('input[type="checkbox"]')).toBeTruthy();
      expect(within(row).getByRole('checkbox', { name: 'In target list: Tent' })).toBeTruthy();
      expect(within(row).getByLabelText('Quantity: Tent')).toBeTruthy();
      // The actions wait behind "⋯" at the end of the row.
      expect(within(row).queryByRole('button', { name: 'Edit' })).toBeNull();
      const more = within(row).getByRole('button', { name: 'Actions for Tent' });
      expect(row.lastElementChild!.contains(more)).toBe(true);
      expect(more.getAttribute('aria-haspopup')).toBe('menu');
      fireEvent.click(more);
      expect(more.getAttribute('aria-expanded')).toBe('true');
      const menu = screen.getByRole('menu');
      // In the body: a card's backdrop-filter would otherwise become the frame of the fixed menu.
      expect(menu.parentElement).toBe(document.body);
      expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Edit', 'Archive', 'Delete item']);
      expect(document.activeElement).toBe(within(menu).getAllByRole('menuitem')[0]);
    });

    it('closes the actions menu with Escape and on a click elsewhere', () => {
      renderTable(tickable);
      const more = screen.getByRole('button', { name: 'Actions for Tent' });
      fireEvent.click(more);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.activeElement).toBe(more);
      fireEvent.click(more);
      fireEvent.pointerDown(document.body);
      expect(screen.queryByRole('menu')).toBeNull();
    });

    it('leaves delete out of the menu in a closet that is not my own', () => {
      renderTable({ ...tickable, isOwn: false });
      fireEvent.click(screen.getByRole('button', { name: 'Actions for Tent' }));
      expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Edit', 'Archive']);
    });

    it('ticks, sets the quantity and edits from a row', () => {
      const onToggleTarget = vi.fn();
      const onTargetQuantity = vi.fn();
      const onEdit = vi.fn();
      renderTable({ ...tickable, onToggleTarget, onTargetQuantity, onEdit });
      const row = screen.getByText('Tent').closest('li')!;
      fireEvent.click(within(row).getByRole('checkbox'));
      expect(onToggleTarget).toHaveBeenCalledWith(expect.objectContaining({ id: 'c' }), true);
      const qty = within(row).getByLabelText('Quantity: Tent');
      fireEvent.input(qty, { target: { value: '3' } });
      nativeChange(qty, '3');
      expect(onTargetQuantity).toHaveBeenCalledWith(expect.objectContaining({ id: 'c' }), 3);
      fireEvent.click(within(row).getByRole('button', { name: 'Actions for Tent' }));
      fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Edit' }));
      expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'c' }));
      expect(screen.queryByRole('menu')).toBeNull();
    });

    it('spells out the lists holding an item and names them on click', () => {
      const inTwo = [
        group('k2', [
          item('c', 'Tent', 'k2', {
            manufacturer: 'MSR',
            inLists: [
              { id: 'l1', name: 'Alps', quantity: 1 },
              { id: 'l2', name: 'Hut', quantity: 1 },
            ],
          }),
        ]),
      ];
      renderTable({ compact: true, groups: inTwo });
      const row = screen.getByText('Tent').closest('li')!;
      expect(row.textContent).toContain('MSR · In 2 lists');
      fireEvent.click(within(row).getByRole('button', { name: 'In 2 lists' }));
      expect(screen.getByRole('tooltip').textContent).toBe('Alps, Hut');
      expect(screen.getByRole('tooltip').parentElement).toBe(document.body);
    });

    it('shows no fields or actions without a target list and edit rights', () => {
      renderTable({ compact: true, canEdit: false });
      const row = screen.getByText('Tent').closest('li')!;
      expect(row.querySelector('input')).toBeNull();
      expect(within(row).queryByRole('button', { name: 'Actions for Tent' })).toBeNull();
    });

    it('keeps an item without a target list to two lines, the menu beside them', () => {
      renderTable({ compact: true });
      const row = screen.getByText('Tent').closest('li')!;
      expect(row.querySelector('.gc-row-controls')).toBeNull();
      expect(within(row).getByRole('button', { name: 'Actions for Tent' })).toBeTruthy();
    });
  });
});
