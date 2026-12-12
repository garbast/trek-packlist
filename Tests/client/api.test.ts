import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, call, setCurrency } from '../../src/client/api';

function stub(invoke: (sub: string, opts: { method: string; body: unknown }) => Promise<unknown>) {
  (globalThis as { trek?: unknown }).trek = { invoke };
}

afterEach(() => {
  delete (globalThis as { trek?: unknown }).trek;
  setCurrency(undefined);
});

describe('call', () => {
  it('posts currency and input and unwraps data', async () => {
    const invoke = vi.fn().mockResolvedValue({ data: { id: 'a' } });
    stub(invoke);
    setCurrency('CHF');
    await expect(call('closet.get', { x: 1 })).resolves.toEqual({ id: 'a' });
    expect(invoke).toHaveBeenCalledWith('/closet.get', { method: 'POST', body: { currency: 'CHF', input: { x: 1 } } });
  });

  it('omits a malformed currency', async () => {
    const invoke = vi.fn().mockResolvedValue({ data: null });
    stub(invoke);
    setCurrency('euro');
    await call('op', {});
    expect(invoke.mock.calls[0]![1].body).toEqual({ input: {} });
  });

  it('throws ApiError with the server code from an error body', async () => {
    stub(() => Promise.reject(Object.assign(new Error('x'), { code: 403, body: { error: 'forbidden', message: 'No access' } })));
    await expect(call('op', {})).rejects.toMatchObject({ name: 'ApiError', code: 'forbidden', message: 'No access' });
  });

  it('maps the host HTTP status when the body is not forwarded', async () => {
    stub(() => Promise.reject(Object.assign(new Error('Request failed'), { code: 404 })));
    const err: unknown = await call('op', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('not_found');
  });

  it('maps unknown failures to internal', async () => {
    stub(() => Promise.reject(new Error('boom')));
    await expect(call('op', {})).rejects.toMatchObject({ code: 'internal' });
  });
});
