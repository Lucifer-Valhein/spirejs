import { BadRequestError, NotFoundError, RateLimit, Service, Transactional } from '@spire-ts/core';
import type {
  CreateOrderInput,
  Currency,
  IOrderRepository,
  IOrderService,
  IPricingEngine,
  OrderRecord,
} from './contracts.js';

@Service()
export class OrderService implements IOrderService {
  /**
   * Notice: BOTH dependencies are pure TypeScript interfaces!
   * - IOrderRepository -> resolved at compile time to SqliteOrderRepository (TypeScript)
   * - IPricingEngine   -> resolved at compile time to RustPricingEngine (Rust WASM!)
   */
  constructor(
    private readonly repo: IOrderRepository,
    private readonly pricing: IPricingEngine,
  ) {}

  @RateLimit({ max: 3, windowMs: 10_000, key: 'orders:create' })
  @Transactional()
  async createOrder(input: CreateOrderInput): Promise<OrderRecord> {
    if (input.items.length === 0) {
      throw new BadRequestError('Order must contain at least one item');
    }

    const computed = input.items.map((item) => {
      // Executes compiled Rust code directly via WebAssembly!
      const feeCents = this.pricing.calculate_fee_cents(item.priceCents, item.feeBps);
      const payoutCents = this.pricing.calculate_payout_cents(item.priceCents, item.feeBps);
      return { ...item, feeCents, payoutCents };
    });

    const totalPriceCents = computed.reduce((sum, i) => sum + i.priceCents, 0);
    const totalPayoutCents = computed.reduce((sum, i) => sum + i.payoutCents, 0);

    const orderId = this.repo.insertOrder({
      storeId: input.storeId,
      currency: input.currency,
      notes: input.notes ?? null,
      totalPriceCents,
      totalPayoutCents,
    });

    for (const item of computed) {
      // Trigger intentional failure mid-transaction to prove @Transactional() rollback!
      if (item.sku === 'FAIL_ROLLBACK') {
        throw new BadRequestError('Simulated mid-transaction failure for SKU FAIL_ROLLBACK');
      }
      this.repo.insertItem({
        orderId,
        sku: item.sku,
        priceCents: item.priceCents,
        feeCents: item.feeCents,
        payoutCents: item.payoutCents,
      });
    }

    const created = this.repo.findById(orderId);
    if (!created) {
      throw new Error('Failed to load newly inserted order');
    }
    return created;
  }

  async getOrder(id: number): Promise<OrderRecord> {
    const order = this.repo.findById(id);
    if (!order) {
      throw new NotFoundError(`Order ${id} not found`);
    }
    return order;
  }

  async listOrders(currency?: Currency): Promise<OrderRecord[]> {
    return this.repo.listAll(currency);
  }
}
