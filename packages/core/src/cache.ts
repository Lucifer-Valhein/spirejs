/**
 * Pluggable cache adapter contract — powers @Cacheable() AOP and manual caching.
 * Swap InMemoryCacheAdapter for RedisCacheAdapter (or any custom adapter) without changing service code.
 */
export interface CacheAdapter {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void>;
  del(key: string): Promise<void>;
  clear?(): Promise<void>;
}

/**
 * Zero-dependency bounded in-memory LRU/TTL cache adapter.
 */
export class InMemoryCacheAdapter implements CacheAdapter {
  private readonly store = new Map<string, { value: unknown; expiresAt: number }>();

  constructor(private readonly maxEntries = 5_000) {}

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt > 0 && Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value as T;
  }

  async set<T = unknown>(key: string, value: T, ttlMs = 60_000): Promise<void> {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    const expiresAt = ttlMs > 0 ? Date.now() + ttlMs : 0;
    this.store.set(key, { value, expiresAt });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async clear(): Promise<void> {
    this.store.clear();
  }
}

export interface RedisClientLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: unknown[]): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

/**
 * Zero-dependency Redis CacheAdapter (compatible with ioredis & node-redis).
 */
export class RedisCacheAdapter implements CacheAdapter {
  constructor(
    private readonly redis: RedisClientLike,
    private readonly prefix = 'aether:cache:',
  ) {}

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const raw = await this.redis.get(this.prefix + key);
    if (raw === null) return undefined;
    return JSON.parse(raw) as T;
  }

  async set<T = unknown>(key: string, value: T, ttlMs = 60_000): Promise<void> {
    const serialized = JSON.stringify(value);
    if (ttlMs > 0) {
      await this.redis.set(this.prefix + key, serialized, 'PX', ttlMs);
    } else {
      await this.redis.set(this.prefix + key, serialized);
    }
  }

  async del(key: string): Promise<void> {
    await this.redis.del(this.prefix + key);
  }
}
