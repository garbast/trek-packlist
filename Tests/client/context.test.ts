import { describe, expect, it } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { systemFor } from '../../src/client/format';

describe('measurement system from the host context', () => {
  it.each([
    ['imperial', 'imperial'],
    ['metric', 'metric'],
    [undefined, 'metric'],
  ] as const)('maps distanceUnit %s to %s', (distanceUnit, system) => {
    expect(systemFor(distanceUnit)).toBe(system);
  });

  it('normalizeContext uses the host value "imperial"', () => {
    const ctx = normalizeContext({ userId: '1', user: null, locale: 'en-US', formats: { distanceUnit: 'imperial' } });
    expect(ctx.format.system).toBe('imperial');
  });

  it('normalizeContext defaults to metric for "metric" and a missing value', () => {
    expect(normalizeContext({ userId: '1', user: null, formats: { distanceUnit: 'metric' } }).format.system).toBe('metric');
    expect(normalizeContext({ userId: '1', user: null }).format.system).toBe('metric');
  });

  it('turns the phone form factor into the compact layout', () => {
    expect(normalizeContext({ userId: '1', user: null, viewport: { formFactor: 'phone' } }).compact).toBe(true);
    expect(normalizeContext({ userId: '1', user: null, viewport: { formFactor: 'desktop' } }).compact).toBe(false);
    expect(normalizeContext({ userId: '1', user: null }).compact).toBe(false);
  });
});
