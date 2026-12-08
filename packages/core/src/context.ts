import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export interface AetherContextStore {
  requestId: string;
  tenantId?: string;
  transaction?: unknown;
  meta: Map<string, unknown>;
}

const storage = new AsyncLocalStorage<AetherContextStore>();

/**
 * Native AsyncLocalStorage-backed execution context.
 * Equivalent to Java's ThreadLocal / Spring RequestContextHolder & TransactionSynchronizationManager,
 * working seamlessly across Node.js, Bun, and Deno async boundaries.
 */
export const AetherContext = {
  run<T>(
    initial: Partial<Omit<AetherContextStore, 'meta'>> & { meta?: Map<string, unknown> },
    fn: () => T,
  ): T {
    const parent = storage.getStore();
    const store: AetherContextStore = {
      requestId: initial.requestId ?? parent?.requestId ?? randomUUID(),
      tenantId: initial.tenantId ?? parent?.tenantId,
      transaction: initial.transaction !== undefined ? initial.transaction : parent?.transaction,
      meta: initial.meta ?? new Map(parent?.meta),
    };
    return storage.run(store, fn);
  },

  current(): AetherContextStore | undefined {
    return storage.getStore();
  },

  requestId(): string | undefined {
    return storage.getStore()?.requestId;
  },

  tenantId(): string | undefined {
    return storage.getStore()?.tenantId;
  },

  getTransaction<T = unknown>(): T | undefined {
    return storage.getStore()?.transaction as T | undefined;
  },

  setTransaction(tx: unknown): void {
    const store = storage.getStore();
    if (store) {
      store.transaction = tx;
    }
  },
};
