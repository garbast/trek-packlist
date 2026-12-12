import { describe, expect, it, vi } from 'vitest';
import type { PluginContext } from 'trek-plugin-sdk';
import { createMockHost } from 'trek-plugin-sdk/testing';
import { RateTable } from '../../../src/server/money/rates';

const host = (ratesResult: Record<string, number> | null) =>
  createMockHost({ grants: ['rates:read'], ratesResult });

describe('RateTable', () => {
  it('converts EUR to USD', async () => {
    const table = await RateTable.load(host({ EUR: 0.92 }).ctx, 'USD');
    expect(table.convert({ cents: 13100, currency: 'EUR' })).toEqual({ cents: 14239, currency: 'USD' });
  });

  it('keeps the viewer currency unchanged', async () => {
    const table = await RateTable.load(host(null).ctx, 'USD');
    expect(table.convert({ cents: 1234, currency: 'USD' })).toEqual({ cents: 1234, currency: 'USD' });
  });

  it('returns per-currency totals when a rate is missing', async () => {
    const table = await RateTable.load(host({ USD: 1.08 }).ctx, 'EUR');
    expect(
      table.total([
        { cents: 1000, currency: 'EUR' },
        { cents: 500, currency: 'CHF' },
      ]),
    ).toEqual({
      converted: null,
      perCurrency: [
        { cents: 500, currency: 'CHF' },
        { cents: 1000, currency: 'EUR' },
      ],
    });
  });

  it('degrades when rates are unavailable', async () => {
    const table = await RateTable.load(host(null).ctx, 'EUR');
    expect(table.convert({ cents: 500, currency: 'USD' })).toBeNull();
  });

  it('degrades and logs a warning when the rates call throws', async () => {
    const warn = vi.fn();
    const get = vi.fn().mockRejectedValue(new Error('boom'));
    const ctx = { rates: { get }, log: { warn } } as unknown as PluginContext;
    const table = await RateTable.load(ctx, 'EUR');
    expect(get).toHaveBeenCalledExactlyOnceWith('EUR');
    expect(warn).toHaveBeenCalledOnce();
    expect(table.convert({ cents: 500, currency: 'USD' })).toBeNull();
    expect(table.convert({ cents: 500, currency: 'EUR' })).toEqual({ cents: 500, currency: 'EUR' });
  });

  it('retries a rates read the host refused for its rate limit', async () => {
    const warn = vi.fn();
    const get = vi.fn().mockRejectedValueOnce(new Error('HOST_ERROR: rate limit exceeded')).mockResolvedValue({ USD: 2 });
    const ctx = { rates: { get }, log: { warn } } as unknown as PluginContext;
    const table = await RateTable.load(ctx, 'EUR');
    expect(get).toHaveBeenCalledTimes(2);
    expect(warn).not.toHaveBeenCalled();
    expect(table.convert({ cents: 500, currency: 'USD' })).toEqual({ cents: 250, currency: 'EUR' });
  });

  it('treats zero, negative and non-finite rates as unavailable', async () => {
    const table = await RateTable.load(host({ AAA: 0, BBB: -1, CCC: Infinity, DDD: NaN }).ctx, 'EUR');
    for (const currency of ['AAA', 'BBB', 'CCC', 'DDD']) {
      expect(table.convert({ cents: 100, currency })).toBeNull();
    }
  });

  it('sums converted amounts and keeps raw per-currency sums sorted', async () => {
    const table = await RateTable.load(host({ USD: 2, CHF: 0.5 }).ctx, 'EUR');
    expect(
      table.total([
        { cents: 1000, currency: 'USD' },
        { cents: 300, currency: 'EUR' },
        { cents: 200, currency: 'USD' },
        { cents: 100, currency: 'CHF' },
      ]),
    ).toEqual({
      converted: { cents: 600 + 300 + 200, currency: 'EUR' },
      perCurrency: [
        { cents: 100, currency: 'CHF' },
        { cents: 300, currency: 'EUR' },
        { cents: 1200, currency: 'USD' },
      ],
    });
  });

  it('totals an empty list as zero in the viewer currency', async () => {
    const table = await RateTable.load(host(null).ctx, 'EUR');
    expect(table.total([])).toEqual({ converted: { cents: 0, currency: 'EUR' }, perCurrency: [] });
  });
});
