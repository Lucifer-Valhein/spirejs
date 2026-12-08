import { DatabaseSync } from 'node:sqlite';
import { SpireContext, type TransactionManager } from '@spire-ts/core';

export interface SqliteTransactionHandle {
  readonly db: DatabaseSync;
  readonly active: boolean;
}

/**
 * Retrieve the active database handle from AsyncLocalStorage if inside a @Transactional() block,
 * or fall back to the provided DatabaseSync connection.
 */
export function currentDatabase(fallback: DatabaseSync): DatabaseSync {
  const tx = SpireContext.getTransaction<SqliteTransactionHandle>();
  return tx?.active ? tx.db : fallback;
}

/**
 * Zero-dependency SQLite TransactionManager powered by Node 22's built-in `node:sqlite`.
 * Provides true Spring-style BEGIN / COMMIT / ROLLBACK semantics coordinated via AsyncLocalStorage.
 */
export class SqliteTransactionManager implements TransactionManager {
  public readonly db: DatabaseSync;
  private txChain: Promise<unknown> = Promise.resolve();

  constructor(filename = ':memory:') {
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
  }

  async runInTransaction<T>(fn: (tx: SqliteTransactionHandle) => Promise<T>): Promise<T> {
    // Serialize concurrent transactions on the single SQLite connection cleanly
    const run = async (): Promise<T> => {
      const handle: SqliteTransactionHandle = { db: this.db, active: true };
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(handle);
        this.db.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // Ignore rollback error if transaction was already closed
        }
        throw err;
      }
    };

    const next = this.txChain.then(run, run);
    this.txChain = next.catch(() => {});
    return next;
  }

  close(): void {
    this.db.close();
  }
}
