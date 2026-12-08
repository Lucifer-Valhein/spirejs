/**
 * Pure TypeScript domain contracts — ZERO DTO classes, ZERO class-validator,
 * ZERO reflect-metadata. @spire-ts/compiler reads these directly at build time.
 */

export type Currency = 'USD' | 'EUR';

export interface OrderLineInput {
  /** @nonEmpty */
  sku: string;
  /** @minimum 1 @integer */
  priceCents: number;
  /** @minimum 0 @integer */
  feeBps: number;
}

export interface CreateOrderInput {
  /** @minimum 1 @integer */
  storeId: number;
  currency: Currency;
  notes?: string;
  /** @minItems 1 */
  items: OrderLineInput[];
}

export interface OrderItemRecord {
  id: number;
  orderId: number;
  sku: string;
  priceCents: number;
  feeCents: number;
  payoutCents: number;
}

export interface OrderRecord {
  id: number;
  storeId: number;
  currency: Currency;
  notes: string | null;
  totalPriceCents: number;
  totalPayoutCents: number;
  items: OrderItemRecord[];
}

/** Polyglot service interface implemented in Rust (compiled to WASM). */
export interface IPricingEngine {
  calculate_fee_cents(priceCents: number, feeBps: number): number;
  calculate_payout_cents(priceCents: number, feeBps: number): number;
}

/** Repository interface — injected into OrderService without string tokens. */
export interface IOrderRepository {
  insertOrder(data: {
    storeId: number;
    currency: Currency;
    notes: string | null;
    totalPriceCents: number;
    totalPayoutCents: number;
  }): number;
  insertItem(data: {
    orderId: number;
    sku: string;
    priceCents: number;
    feeCents: number;
    payoutCents: number;
  }): void;
  findById(id: number): OrderRecord | undefined;
  listAll(currency?: Currency): OrderRecord[];
}

export interface IOrderService {
  createOrder(input: CreateOrderInput): Promise<OrderRecord>;
  getOrder(id: number): Promise<OrderRecord>;
  listOrders(currency?: Currency): Promise<OrderRecord[]>;
}
