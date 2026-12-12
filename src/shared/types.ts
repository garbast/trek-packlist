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
  /** The list owner's closet (items a list grantee may add from); `null` until the owner has one. */
  ownerClosetId: string | null;
  groups: CategoryGroup[];
  totals: { weightCg: number; wornCg: number; packCg: number; price: PriceTotals };
}

export interface BridgeAuth {
  secret: string;
  userId: number;
  currency: string;
}

export interface MemberOverview {
  userId: number;
  name: string;
  assignment: { listId: string; listName: string; available: boolean } | null;
  progress: { packed: number; total: number } | null;
}

export interface PackViewResult {
  memberId: number;
  memberName: string;
  canTick: boolean;
  canChange: boolean;
  state: 'none' | 'unavailable' | 'ok';
  list: ListView | null;
  packedItemIds: string[];
}

export interface ExportApi {
  tripOverview(a: BridgeAuth & { tripId: number }): Promise<{ members: MemberOverview[] }>;
  packView(a: BridgeAuth & { tripId: number; memberId: number }): Promise<PackViewResult>;
  assignableLists(a: BridgeAuth): Promise<Array<{ id: string; name: string; ownerName: string }>>;
  assignList(a: BridgeAuth & { tripId: number; listId: string }): Promise<{ ok: true }>;
  setPacked(a: BridgeAuth & { tripId: number; itemId: string; packed: boolean }): Promise<{ ok: true }>;
}

export type BridgeError = {
  error: 'bridge_not_configured' | 'bridge_secret_mismatch' | 'forbidden' | 'not_found' | 'bad_request';
  message: string;
};
