import { AetherContext, type TransactionManager } from '@aether/core';

export interface DrizzleDbLike<TTx = unknown> {
  transaction<T>(callback: (tx: TTx) => Promise<T>): Promise<T>;
}

/**
 * Retrieve the active Drizzle transaction handle from AsyncLocalStorage inside @Transactional(),
 * or fall back to the root Drizzle `db` instance.
 */
export function currentDrizzleDb<TDb>(fallback: TDb): TDb {
  return AetherContext.getTransaction<TDb>() ?? fallback;
}

/**
 * Zero-dependency TransactionManager adapter for Drizzle ORM (PostgreSQL, MySQL, SQLite).
 */
export class DrizzleTransactionManager<TTx = unknown> implements TransactionManager {
  constructor(public readonly db: DrizzleDbLike<TTx>) {}

  async runInTransaction<T>(fn: (tx: TTx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => fn(tx));
  }
}
