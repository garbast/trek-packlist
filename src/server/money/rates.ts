import type { PluginContext } from 'trek-plugin-sdk';
import type { Money, PriceTotals } from '../../shared/types';
import { withHostRetry } from '../host/retry';

/** Converts prices into the viewer's currency using TREK's exchange rates. */
export class RateTable {
  private constructor(
    private readonly viewerCurrency: string,
    /** Units of quote currency per 1 unit of the viewer currency. */
    private readonly rates: Record<string, number>,
  ) {}

  static async load(ctx: PluginContext, viewerCurrency: string): Promise<RateTable> {
    let rates: Record<string, number> | null = null;
    try {
      rates = await withHostRetry(() => ctx.rates.get(viewerCurrency));
    } catch (err) {
      ctx.log.warn('exchange rates unavailable', { error: err instanceof Error ? err.message : String(err) });
    }
    return new RateTable(viewerCurrency, rates ?? {});
  }

  convert(m: Money): Money | null {
    if (m.currency === this.viewerCurrency) return { ...m };
    const rate = this.rates[m.currency];
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;
    return { cents: Math.round(m.cents / rate), currency: this.viewerCurrency };
  }

  total(amounts: Money[]): PriceTotals {
    const sums = new Map<string, number>();
    let converted: number | null = 0;
    for (const m of amounts) {
      sums.set(m.currency, (sums.get(m.currency) ?? 0) + m.cents);
      const c = this.convert(m);
      converted = c && converted !== null ? converted + c.cents : null;
    }
    return {
      converted: converted === null ? null : { cents: converted, currency: this.viewerCurrency },
      perCurrency: [...sums]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([currency, cents]) => ({ cents, currency })),
    };
  }
}
