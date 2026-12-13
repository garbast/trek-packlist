import { afterEach, describe, expect, it } from 'vitest';
import type { PluginRequest } from 'trek-plugin-sdk';
import { ops } from '../../../src/server/ops';
import { engines, makeHarness } from '../../Support/harness';

describe.each(engines())('closet ops ($name)', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });

  it('are registered and validate input', async () => {
    const h = await makeHarness({ engine: name });
    closers.push(h.close);
    const call = (op: string, input: unknown) =>
      ops
        .find((o) => o.name === op)!
        .run({ user: { id: 1, username: 'u1' }, body: { input } } as unknown as PluginRequest, h.ctx, h.db, Date.now);
    const grams = { value: 1, unit: 'g' };

    const { id: closetId } = (await call('ensureCloset', undefined)) as { id: string };
    const item = (await call('saveItem', {
      closetId,
      name: ' Tent ',
      weight: { value: 1.5, unit: 'kg' },
    })) as { weightCg: number; name: string };
    expect(item).toMatchObject({ name: 'Tent', weightCg: 150000 });

    await expect(call('saveItem', { closetId, name: '', weight: grams })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(call('saveItem', { closetId, name: 'x', weight: { value: 1e7, unit: 'kg' } })).rejects.toMatchObject({
      code: 'bad_request',
    });
    await expect(
      call('saveItem', { closetId, name: 'x', weight: grams, price: { amount: 1, currency: 'eur' } }),
    ).rejects.toMatchObject({ code: 'bad_request' });
    const view = (await call('getCloset', { closetId, includeArchived: 0 })) as { groups: Array<{ total: number }> };
    expect(view.groups.map((g) => g.total)).toEqual([1]);
    const loose = (await call('getCloset', { closetId, categoryId: null })) as { groups: Array<{ categoryId: unknown }> };
    expect(loose.groups.map((g) => g.categoryId)).toEqual([null]);
    await expect(call('getCloset', { closetId, categoryId: '' })).rejects.toMatchObject({ code: 'bad_request' });
    expect(await call('getClosetSummary', { closetId })).toMatchObject({ id: closetId, isOwn: true, canEdit: true });
    await expect(call('getClosetSummary', {})).rejects.toMatchObject({ code: 'bad_request' });
  });
});
