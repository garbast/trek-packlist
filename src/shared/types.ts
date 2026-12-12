export interface Money {
  cents: number;
  currency: string;
}

export interface PriceTotals {
  converted: Money | null;
  perCurrency: Money[];
}
