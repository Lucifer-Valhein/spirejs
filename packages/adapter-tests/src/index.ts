import assert from 'node:assert/strict';
import {
  AetherContext,
  invokeTransactional,
  type CacheAdapter,
  type ExecutionContext,
  type RateLimiterAdapter,
  type TransactionManager,
} from '@aether/core';
import { createAuthGuard, type AuthAdapter } from '@aether/auth';
import type { StorageAdapter } from '@aether/storage';
import type { QueueDriver } from '@aether/queues';

export interface ConformanceReport {
  suite: string;
  passed: number;
  total: number;
  checks: string[];
}

async function runChecks(
  suite: string,
  steps: Array<[string, () => Promise<void> | void]>,
): Promise<ConformanceReport> {
  const checks: string[] = [];
  for (const [label, fn] of steps) {
    try {
      await fn();
      checks.push(label);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`[Aether Conformance: ${suite}] Failed "${label}": ${msg}`);
    }
  }
  return { suite, passed: checks.length, total: steps.length, checks };
}

function makeExecutionContext(headers: Record<string, string> = {}): ExecutionContext {
  return {
    controller: 'ConformanceController',
    action: 'check',
    method: 'GET',
    path: '/conformance-check',
    headers,
    params: {},
    query: {},
    metadata: Object.freeze({}),
    readRawBody: async () => Buffer.alloc(0),
    state: new Map<string, unknown>(),
  };
}

/**
 * Verifies any CacheAdapter implementation against the Aether v1 CacheAdapter contract.
 */
export async function runCacheAdapterConformance(
  factory: () => CacheAdapter | Promise<CacheAdapter>,
  cleanup?: () => void | Promise<void>,
): Promise<ConformanceReport> {
  const cache = await factory();
  try {
    return await runChecks('CacheAdapter', [
      [
        'returns undefined for missing keys',
        async () => {
          const miss = await cache.get('aether:conformance:missing');
          assert.equal(miss, undefined);
        },
      ],
      [
        'stores and retrieves primitive and structured JSON values',
        async () => {
          await cache.set('aether:conformance:str', 'hello', 5_000);
          assert.equal(await cache.get<string>('aether:conformance:str'), 'hello');

          const payload = { id: 42, tags: ['aot', 'ts7'], nested: { ok: true } };
          await cache.set('aether:conformance:obj', payload, 5_000);
          assert.deepEqual(await cache.get('aether:conformance:obj'), payload);
        },
      ],
      [
        'deletes existing keys cleanly',
        async () => {
          await cache.set('aether:conformance:del', 123, 5_000);
          await cache.del('aether:conformance:del');
          assert.equal(await cache.get('aether:conformance:del'), undefined);
        },
      ],
      [
        'honors short TTL expiration',
        async () => {
          await cache.set('aether:conformance:ttl', 'ephemeral', 35);
          assert.equal(await cache.get('aether:conformance:ttl'), 'ephemeral');
          await new Promise((r) => setTimeout(r, 60));
          assert.equal(await cache.get('aether:conformance:ttl'), undefined);
        },
      ],
    ]);
  } finally {
    await cleanup?.();
  }
}

/**
 * Verifies any StorageAdapter implementation against the Aether v1 StorageAdapter contract.
 */
export async function runStorageAdapterConformance(
  factory: () => StorageAdapter | Promise<StorageAdapter>,
  cleanup?: () => void | Promise<void>,
): Promise<ConformanceReport> {
  const storage = await factory();
  try {
    return await runChecks('StorageAdapter', [
      [
        'returns null and exists=false for missing keys',
        async () => {
          assert.equal(await storage.exists('conformance/does-not-exist.txt'), false);
          assert.equal(await storage.get('conformance/does-not-exist.txt'), null);
        },
      ],
      [
        'puts and reads UTF-8 string payloads with nested key paths',
        async () => {
          const key = 'conformance/nested/hello.txt';
          await storage.put(key, 'aether-storage-ok', { contentType: 'text/plain' });
          assert.equal(await storage.exists(key), true);
          const buf = await storage.get(key);
          assert.ok(Buffer.isBuffer(buf), 'get() must return a Buffer');
          assert.equal(buf.toString('utf8'), 'aether-storage-ok');
        },
      ],
      [
        'puts and reads binary Buffer payloads losslessly',
        async () => {
          const key = 'conformance/bin/bytes.bin';
          const raw = Buffer.from([0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff]);
          await storage.put(key, raw, { contentType: 'application/octet-stream' });
          const read = await storage.get(key);
          assert.ok(read && read.equals(raw), 'binary payload must match byte-for-byte');
        },
      ],
      [
        'deletes objects cleanly and is idempotent on missing keys',
        async () => {
          const key = 'conformance/nested/hello.txt';
          await storage.delete(key);
          assert.equal(await storage.exists(key), false);
          assert.equal(await storage.get(key), null);
          await storage.delete(key); // idempotent
        },
      ],
    ]);
  } finally {
    await cleanup?.();
  }
}

export interface AuthConformanceOptions<TUser> {
  adapter: AuthAdapter<TUser>;
  validHeaders: Record<string, string>;
  invalidHeaders?: Record<string, string>;
}

/**
 * Verifies any AuthAdapter implementation and its compatibility with createAuthGuard().
 */
export async function runAuthAdapterConformance<TUser = Record<string, unknown>>(
  options: AuthConformanceOptions<TUser>,
): Promise<ConformanceReport> {
  const { adapter, validHeaders, invalidHeaders } = options;
  const guard = createAuthGuard(adapter);

  return runChecks('AuthAdapter', [
    [
      'returns null when no credentials are provided',
      async () => {
        const user = await adapter.verifyRequest(makeExecutionContext({}));
        assert.equal(user, null);
      },
    ],
    [
      'resolves authenticated user for valid credentials',
      async () => {
        const user = await adapter.verifyRequest(makeExecutionContext(validHeaders));
        assert.ok(user !== null && user !== undefined, 'expected non-null user');
      },
    ],
    [
      'populates context.state("user") via createAuthGuard() and rejects unauthenticated requests',
      async () => {
        const validCtx = makeExecutionContext(validHeaders);
        assert.equal(await guard.canActivate(validCtx), true);
        assert.ok(validCtx.state.get('user') !== undefined);

        const anonCtx = makeExecutionContext({});
        await assert.rejects(async () => guard.canActivate(anonCtx));
      },
    ],
    [
      'rejects invalid credentials cleanly (returns null or throws UnauthorizedError)',
      async () => {
        if (!invalidHeaders) return;
        const badCtx = makeExecutionContext(invalidHeaders);
        await assert.rejects(async () => guard.canActivate(badCtx));
      },
    ],
  ]);
}

/**
 * Verifies any QueueDriver implementation against the Aether v1 QueueDriver contract.
 */
export async function runQueueDriverConformance(
  factory: () => QueueDriver | Promise<QueueDriver>,
  cleanup?: () => void | Promise<void>,
): Promise<ConformanceReport> {
  const driver = await factory();
  try {
    return await runChecks('QueueDriver', [
      [
        'registers processor, enqueues job, and delivers payload with job metadata',
        async () => {
          const received: Array<{ id: string; name: string; data: unknown; attempt: number }> = [];
          driver.registerProcessor('conformance-q', 'ping', (job) => {
            received.push({ id: job.id, name: job.name, data: job.data, attempt: job.attempt });
          });
          const jobId = await driver.enqueue('conformance-q', 'ping', { msg: 'ok' });
          assert.ok(typeof jobId === 'string' && jobId.length > 0, 'enqueue must return job id');
          assert.equal(received.length, 1);
          assert.equal(received[0]?.name, 'ping');
          assert.deepEqual(received[0]?.data, { msg: 'ok' });
          assert.equal(received[0]?.attempt, 1);
        },
      ],
      [
        'retries failing job up to configured attempts',
        async () => {
          let calls = 0;
          driver.registerProcessor('conformance-q', 'flaky', () => {
            calls++;
            if (calls < 2) throw new Error('transient failure');
          });
          await driver.enqueue('conformance-q', 'flaky', { step: 1 }, { attempts: 3 });
          assert.equal(calls, 2);
        },
      ],
    ]);
  } finally {
    await cleanup?.();
  }
}

/**
 * Verifies any TransactionManager implementation against Aether's AsyncLocalStorage propagation contract.
 */
export async function runTransactionManagerConformance(
  factory: () => TransactionManager | Promise<TransactionManager>,
  cleanup?: () => void | Promise<void>,
): Promise<ConformanceReport> {
  const txManager = await factory();
  try {
    return await runChecks('TransactionManager', [
      [
        'starts a transaction, binds tx into AetherContext, and returns fn result',
        async () => {
          let seenTx: unknown;
          const result = await invokeTransactional(txManager, async () => {
            seenTx = AetherContext.getTransaction();
            return 'committed';
          });
          assert.equal(result, 'committed');
          assert.ok(seenTx !== undefined, 'transaction handle must be visible in AetherContext');
          assert.equal(AetherContext.getTransaction(), undefined, 'tx must clear after scope exits');
        },
      ],
      [
        'propagates existing transaction into nested invokeTransactional (REQUIRED semantics)',
        async () => {
          let outerTx: unknown;
          let innerTx: unknown;
          await invokeTransactional(txManager, async () => {
            outerTx = AetherContext.getTransaction();
            await invokeTransactional(txManager, async () => {
              innerTx = AetherContext.getTransaction();
            });
          });
          assert.ok(outerTx !== undefined);
          assert.equal(innerTx, outerTx, 'nested transaction must reuse parent transaction handle');
        },
      ],
      [
        'propagates errors thrown inside a transaction cleanly',
        async () => {
          await assert.rejects(
            async () =>
              invokeTransactional(txManager, async () => {
                throw new Error('forced rollback');
              }),
            /forced rollback/,
          );
          assert.equal(AetherContext.getTransaction(), undefined);
        },
      ],
    ]);
  } finally {
    await cleanup?.();
  }
}

/**
 * Verifies any RateLimiterAdapter implementation against the Aether v1 RateLimiterAdapter contract.
 */
export async function runRateLimiterConformance(
  factory: () => RateLimiterAdapter | Promise<RateLimiterAdapter>,
  cleanup?: () => void | Promise<void>,
): Promise<ConformanceReport> {
  const limiter = await factory();
  try {
    return await runChecks('RateLimiterAdapter', [
      [
        'allows requests up to max within window and rejects overflow',
        async () => {
          await limiter.consume('conformance-rl', 2, 120);
          await limiter.consume('conformance-rl', 2, 120);
          await assert.rejects(async () => limiter.consume('conformance-rl', 2, 120));
        },
      ],
      [
        'recovers after window expires',
        async () => {
          await limiter.consume('conformance-rl-win', 1, 40);
          await assert.rejects(async () => limiter.consume('conformance-rl-win', 1, 40));
          await new Promise((r) => setTimeout(r, 60));
          await limiter.consume('conformance-rl-win', 1, 40);
        },
      ],
    ]);
  } finally {
    await cleanup?.();
  }
}
