import { SpireContext, type TransactionManager } from '@spire-ts/core';

export interface SequelizeLike<TTx = unknown> {
  transaction<T>(autoCallback: (t: TTx) => Promise<T>): Promise<T>;
}

/**
 * Retrieve the active Sequelize Transaction from AsyncLocalStorage if inside a @Transactional() method.
 * Pass directly into Sequelize calls: `Model.create(data, { transaction: currentSequelizeTransaction() })`.
 */
export function currentSequelizeTransaction<TTx = unknown>(): TTx | undefined {
  return SpireContext.getTransaction<TTx>();
}

/**
 * Plug-and-play TransactionManager adapter for Sequelize (MySQL, PostgreSQL, MariaDB).
 * Duck-typed so @spire-ts/data stays zero-dependency while integrating directly with existing Sequelize apps.
 */
export class SequelizeTransactionManager<TTx = unknown> implements TransactionManager {
  constructor(public readonly sequelize: SequelizeLike<TTx>) {}

  async runInTransaction<T>(fn: (tx: TTx) => Promise<T>): Promise<T> {
    return this.sequelize.transaction(async (t) => fn(t));
  }
}
