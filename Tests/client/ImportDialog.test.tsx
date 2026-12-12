// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { setLanguage } from '../../src/client/i18n';
import { ImportDialog } from '../../src/client/views/ImportDialog';

const csv = (n: number) =>
  ['Item Name,Category,desc,qty,weight,unit,url,price,worn,consumable']
    .concat(Array.from({ length: n }, (_, i) => `Item ${i},Cat ${i % 3},,1,${100 + i},g,,${i},,`))
    .join('\n');

const ctx = normalizeContext({ userId: '1', user: { name: 'Me' }, locale: 'en-US', formats: { currency: 'CHF' } });
let invoke: ReturnType<typeof vi.fn>;
let closetEmpty: boolean;

type Input = { importId: string; batchNo: number; rows: unknown[]; currency: string; listId?: string };
type Opts = { body: { input: Input } };

beforeEach(() => {
  closetEmpty = true;
  invoke = vi.fn(async (sub: string) => {
    if (sub === '/closetIsEmpty') return { data: closetEmpty };
    return { data: { created: 1, matched: 0, duplicate: false } };
  });
  (globalThis as { trek?: unknown }).trek = { invoke };
});

afterEach(() => {
  cleanup();
  setLanguage('en');
  delete (globalThis as { trek?: unknown }).trek;
});

const pick = async (text: string) => {
  const input = screen.getByLabelText('CSV file') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([text], 'inventory.csv', { type: 'text/csv' })] } });
  await screen.findByText(/rows? ready/);
};

const batches = (op: string): Input[] =>
  invoke.mock.calls.filter((c) => c[0] === `/${op}`).map((c) => (c[1] as Opts).body.input);

describe('ImportDialog', () => {
  it('sends 60 fixture rows in 3 batches of 25/25/10 with one importId', async () => {
    render(<ImportDialog ctx={ctx} target={{ kind: 'closet' }} />);
    await pick(csv(60));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(batches('importIntoCloset')).toHaveLength(3));
    const sent = batches('importIntoCloset');
    expect(sent.map((b) => b.rows.length)).toEqual([25, 25, 10]);
    expect(sent.map((b) => b.batchNo)).toEqual([0, 1, 2]);
    expect(new Set(sent.map((b) => b.importId)).size).toBe(1);
    expect(sent[0]!.currency).toBe('CHF');
    await screen.findByText(/Imported: 3 created, 0 matched/);
  });

  it('uses importIntoList with the list id for a list target', async () => {
    render(<ImportDialog ctx={ctx} target={{ kind: 'list', listId: 'l9' }} />);
    await pick(csv(3));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(batches('importIntoList')).toHaveLength(1));
    expect(batches('importIntoList')[0]!.listId).toBe('l9');
    expect(invoke.mock.calls.some((c) => c[0] === '/closetIsEmpty')).toBe(false);
  });

  it('retries a failed batch with the same batchNo', async () => {
    let failed = false;
    invoke.mockImplementation(async (sub: string, opts: Opts) => {
      if (sub === '/closetIsEmpty') return { data: true };
      if (opts.body.input.batchNo === 1 && !failed) {
        failed = true;
        throw { code: 500 };
      }
      return { data: { created: 1, matched: 0, duplicate: false } };
    });
    render(<ImportDialog ctx={ctx} target={{ kind: 'closet' }} />);
    await pick(csv(30));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText(/Imported: 2 created/);
    expect(batches('importIntoCloset').map((b) => b.batchNo)).toEqual([0, 1, 1]);
  });

  it('stops and names the batch when the retry fails too', async () => {
    invoke.mockImplementation(async (sub: string, opts: Opts) => {
      if (sub === '/closetIsEmpty') return { data: true };
      if (opts.body.input.batchNo === 1) throw { code: 400 };
      return { data: { created: 1, matched: 0, duplicate: false } };
    });
    render(<ImportDialog ctx={ctx} target={{ kind: 'closet' }} />);
    await pick(csv(80));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText(/Batch 2 of 4 failed/);
    expect(batches('importIntoCloset').map((b) => b.batchNo)).toEqual([0, 1, 1]);
  });

  it('counts a duplicate response as success', async () => {
    invoke.mockImplementation(async (sub: string) =>
      sub === '/closetIsEmpty' ? { data: true } : { data: { created: 5, matched: 5, duplicate: true } },
    );
    render(<ImportDialog ctx={ctx} target={{ kind: 'closet' }} />);
    await pick(csv(2));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText(/Imported: 0 created, 0 matched/);
  });

  it('warns when the closet is not empty', async () => {
    closetEmpty = false;
    render(<ImportDialog ctx={ctx} target={{ kind: 'closet' }} />);
    await pick(csv(2));
    expect(await screen.findByText(/closet already contains items/)).toBeTruthy();
  });

  it('shows rows with errors in the preview and preselects the currency', async () => {
    render(<ImportDialog ctx={ctx} target={{ kind: 'closet' }} />);
    await pick(`${csv(2)}\n,Cat,,1,5,g,,,,`);
    expect(screen.getByText(/Row 3: Item name is empty/)).toBeTruthy();
    expect((screen.getByLabelText('Currency') as HTMLSelectElement).value).toBe('CHF');
  });

  it('resumes at the failed batch with the same importId and disables Import after success', async () => {
    let failing = true;
    invoke.mockImplementation(async (sub: string, opts: Opts) => {
      if (sub === '/closetIsEmpty') return { data: true };
      if (opts.body.input.batchNo === 1 && failing) throw { code: 500 };
      return { data: { created: 1, matched: 0, duplicate: false } };
    });
    render(<ImportDialog ctx={ctx} target={{ kind: 'closet' }} />);
    await pick(csv(60));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText(/Batch 2 of 3 failed/);
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText(/Imported: 3 created/);
    const sent = batches('importIntoCloset');
    expect(sent.map((b) => b.batchNo)).toEqual([0, 1, 1, 1, 2]);
    expect(new Set(sent.map((b) => b.importId)).size).toBe(1);
    expect((screen.getByRole('button', { name: 'Import' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
