import { SpireContext, type TransactionManager } from '@spire-ts/core';

export interface PrismaClientLike<TTx = unknown> {
  $transaction<T>(fn: (tx: TTx) => Promise<T>): Promise<T>;
}

/**
 * Retrieve the active Prisma Interactive Transaction client inside @Transactional(),
 * or fall back to the root PrismaClient.
 */
export function currentPrismaClient<TClient>(fallback: TClient): TClient {
  return SpireContext.getTransaction<TClient>() ?? fallback;
}

/**
 * Zero-dependency TransactionManager adapter for Prisma interactive transactions.
 */
export class PrismaTransactionManager<TTx = unknown> implements TransactionManager {
  constructor(public readonly prisma: PrismaClientLike<TTx>) {}

  async runInTransaction<T>(fn: (tx: TTx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => fn(tx));
  }
}
