import { AetherContext } from './context.js';
import { InMemoryCacheAdapter, type CacheAdapter } from './cache.js';
import { RateLimitError } from './errors.js';

export interface TransactionManager {
  runInTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T>;
}

export interface RateLimiterAdapter {
  consume(key: string, max: number, windowMs: number): void | Promise<void>;
}

/**
 * Called by compile-time generated AOP wrappers for @Transactional() methods.
 * Supports nested propagation: if a transaction is already active in AsyncLocalStorage,
 * the method participates in the existing transaction automatically.
 */
export async function invokeTransactional<T>(
  txManager: TransactionManager,
  fn: () => Promise<T>,
): Promise<T> {
  // Join existing active transaction if already inside one (Spring REQUIRED propagation)
  if (AetherContext.getTransaction() !== undefined) {
    return fn();
  }

  return txManager.runInTransaction(async (tx) => {
    return AetherContext.run({ transaction: tx }, fn);
  });
}

/**
 * In-memory sliding-window rate limiter invoked by compile-time generated @RateLimit() wrappers.
 * Keys automatically partition by tenantId when present in AsyncLocalStorage.
 */
export class InMemoryRateLimiter implements RateLimiterAdapter {
  private readonly buckets = new Map<string, number[]>();

  consume(key: string, max: number, windowMs: number): void {
    const now = Date.now();
    const tenant = AetherContext.tenantId();
    const compositeKey = tenant ? `${tenant}:${key}` : key;

    const cutoff = now - windowMs;
    const timestamps = (this.buckets.get(compositeKey) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= max) {
      const oldest = timestamps[0] ?? now;
      const retryAfterMs = Math.max(1, oldest + windowMs - now);
      this.buckets.set(compositeKey, timestamps);
      throw new RateLimitError(
        `Rate limit exceeded for "${compositeKey}" (${max} per ${windowMs}ms)`,
        retryAfterMs,
      );
    }

    timestamps.push(now);
    this.buckets.set(compositeKey, timestamps);
  }

  reset(): void {
    this.buckets.clear();
  }
}

export const defaultRateLimiter = new InMemoryRateLimiter();

export async function invokeRateLimited<T>(
  options: { key: string; max: number; windowMs: number },
  fn: () => Promise<T>,
  limiter: RateLimiterAdapter = defaultRateLimiter,
): Promise<T> {
  await limiter.consume(options.key, options.max, options.windowMs);
  return fn();
}

export const defaultCacheAdapter = new InMemoryCacheAdapter();

/**
 * Called by compile-time generated AOP wrappers for @Cacheable() methods.
 * Automatically partitions cache keys by tenantId when present in AsyncLocalStorage.
 */
export async function invokeCacheable<T>(
  options: { key: string; ttlMs: number },
  args: unknown[],
  fn: () => Promise<T>,
  cache: CacheAdapter = defaultCacheAdapter,
): Promise<T> {
  const tenant = AetherContext.tenantId();
  const argsKey = args.length > 0 ? ':' + JSON.stringify(args) : '';
  const compositeKey = `${tenant ? tenant + ':' : ''}${options.key}${argsKey}`;

  const hit = await cache.get<T>(compositeKey);
  if (hit !== undefined) {
    return hit;
  }

  const value = await fn();
  if (value !== undefined) {
    await cache.set(compositeKey, value, options.ttlMs);
  }
  return value;
}
