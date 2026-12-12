import { formatMoney } from '../shared/money';
import { formatWeight } from '../shared/units';

export interface FormatEnv {
  locale: string;
  system: 'metric' | 'imperial';
}

export const weight = (cg: number, env: FormatEnv): string => formatWeight(cg, env.system, env.locale);

export const money = (cents: number, currency: string, env: FormatEnv): string =>
  formatMoney(cents, currency, env.locale);

export function systemFor(distanceUnit: string | undefined): FormatEnv['system'] {
  return distanceUnit === 'imperial' ? 'imperial' : 'metric';
}
