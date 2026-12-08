import { SpireContext, type TransactionManager } from '@spire-ts/core';

export interface KyselyDbLike<TTx = unknown> {
  transaction(): {
    execute<T>(callback: (trx: TTx) => Promise<T>): Promise<T>;
  };
}

/**
 * Retrieve the active Kysely Transaction inside @Transactional(),
 * or fall back to the root Kysely instance.
 */
export function currentKyselyDb<TDb>(fallback: TDb): TDb {
  return SpireContext.getTransaction<TDb>() ?? fallback;
}

/**
 * Zero-dependency TransactionManager adapter for Kysely (PostgreSQL, MySQL, SQLite).
 */
export class KyselyTransactionManager<TTx = unknown> implements TransactionManager {
  constructor(public readonly db: KyselyDbLike<TTx>) {}

  async runInTransaction<T>(fn: (tx: TTx) => Promise<T>): Promise<T> {
    return this.db.transaction().execute(async (trx) => fn(trx));
  }
}
