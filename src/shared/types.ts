export interface Money {
  cents: number;
  currency: string;
}

export interface PriceTotals {
  converted: Money | null;
  perCurrency: Money[];
}

export interface EntryView {
  itemId: string;
  name: string;
  manufacturer: string;
  product: string;
  quantity: number;
  wornQuantity: number;
  weightCg: number;
  lineWeightCg: number;
  /** Unit price. */
  price: { original: Money; converted: Money | null } | null;
  /** `null` = the list owner's own item. */
  owner: { userId: number; name: string } | null;
  itemEditable: boolean;
  archived: boolean;
}

export interface CategoryGroup {
  name: string | null;
  entries: EntryView[];
  weightCg: number;
  price: PriceTotals;
}

export interface ListView {
  id: string;
  name: string;
  description: string;
  ownerId: number;
  ownerName: string;
  isOwner: boolean;
  canEdit: boolean;
  groups: CategoryGroup[];
  totals: { weightCg: number; wornCg: number; packCg: number; price: PriceTotals };
}
