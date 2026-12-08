import { Repository, type LifecycleAware } from '@spire-ts/core';
import { currentDatabase, SqliteTransactionManager } from '@spire-ts/data';
import type { Currency, IOrderRepository, OrderItemRecord, OrderRecord } from './contracts.js';

@Repository()
export class SqliteOrderRepository implements IOrderRepository, LifecycleAware {
  constructor(private readonly txManager: SqliteTransactionManager) {}

  onInit(): void {
    this.txManager.db.exec(`
      CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL,
        currency TEXT NOT NULL,
        notes TEXT,
        total_price_cents INTEGER NOT NULL,
        total_payout_cents INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        sku TEXT NOT NULL,
        price_cents INTEGER NOT NULL,
        fee_cents INTEGER NOT NULL,
        payout_cents INTEGER NOT NULL
      );
    `);
  }

  insertOrder(data: {
    storeId: number;
    currency: Currency;
    notes: string | null;
    totalPriceCents: number;
    totalPayoutCents: number;
  }): number {
    const db = currentDatabase(this.txManager.db);
    const stmt = db.prepare(
      `INSERT INTO orders (store_id, currency, notes, total_price_cents, total_payout_cents)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const result = stmt.run(
      data.storeId,
      data.currency,
      data.notes,
      data.totalPriceCents,
      data.totalPayoutCents,
    );
    return Number(result.lastInsertRowid);
  }

  insertItem(data: {
    orderId: number;
    sku: string;
    priceCents: number;
    feeCents: number;
    payoutCents: number;
  }): void {
    const db = currentDatabase(this.txManager.db);
    const stmt = db.prepare(
      `INSERT INTO order_items (order_id, sku, price_cents, fee_cents, payout_cents)
       VALUES (?, ?, ?, ?, ?)`,
    );
    stmt.run(data.orderId, data.sku, data.priceCents, data.feeCents, data.payoutCents);
  }

  findById(id: number): OrderRecord | undefined {
    const db = currentDatabase(this.txManager.db);
    const row = db
      .prepare(`SELECT * FROM orders WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return undefined;

    const itemRows = db
      .prepare(`SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC`)
      .all(id) as Record<string, unknown>[];

    return this.mapOrder(row, itemRows);
  }

  listAll(currency?: Currency): OrderRecord[] {
    const db = currentDatabase(this.txManager.db);
    const rows = (
      currency
        ? db.prepare(`SELECT * FROM orders WHERE currency = ? ORDER BY id ASC`).all(currency)
        : db.prepare(`SELECT * FROM orders ORDER BY id ASC`).all()
    ) as Record<string, unknown>[];

    return rows.map((row) => {
      const orderId = Number(row.id);
      const itemRows = db
        .prepare(`SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC`)
        .all(orderId) as Record<string, unknown>[];
      return this.mapOrder(row, itemRows);
    });
  }

  private mapOrder(row: Record<string, unknown>, itemRows: Record<string, unknown>[]): OrderRecord {
    const items: OrderItemRecord[] = itemRows.map((ir) => ({
      id: Number(ir.id),
      orderId: Number(ir.order_id),
      sku: String(ir.sku),
      priceCents: Number(ir.price_cents),
      feeCents: Number(ir.fee_cents),
      payoutCents: Number(ir.payout_cents),
    }));

    return {
      id: Number(row.id),
      storeId: Number(row.store_id),
      currency: String(row.currency) as Currency,
      notes: row.notes === null ? null : String(row.notes),
      totalPriceCents: Number(row.total_price_cents),
      totalPayoutCents: Number(row.total_payout_cents),
      items,
    };
  }
}
