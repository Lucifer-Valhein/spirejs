# SpireJS Adapter Architecture & Authoring Guide

SpireJS keeps its core tiny and zero-bloat by defining **clean, duck-typed adapter contracts** for every infrastructure layer. You can swap databases, caches, queues, auth providers, object storage, or telemetry backends without touching application or controller code.

---

## Built-In Daily-Driver Adapters

| Layer | Contract Interface | Built-In / Ready Adapters | Package |
| :--- | :--- | :--- | :--- |
| **Database Transactions** | `TransactionManager` | `DrizzleTransactionManager`, `PrismaTransactionManager`, `KyselyTransactionManager`, `SequelizeTransactionManager`, `SqliteTransactionManager` | `@spire-ts/data` |
| **Caching (`@Cacheable`)** | `CacheAdapter` | `InMemoryCacheAdapter` (LRU + TTL), `RedisCacheAdapter` (`ioredis` / `node-redis`) | `@spire-ts/core` |
| **Rate Limiting (`@RateLimit`)** | `RateLimiterAdapter` | `InMemoryRateLimiter` (sliding-window, tenant-aware) | `@spire-ts/core` |
| **Authentication** | `AuthAdapter<TUser>` | `JwtService` (HS256), `BearerJwtAuthAdapter`, `PasswordHasher` (`scrypt`) | `@spire-ts/auth` |
| **File & Object Storage** | `StorageAdapter` | `LocalStorageAdapter` (path-traversal safe), `S3StorageAdapter` (AWS S3 / R2 / MinIO) | `@spire-ts/storage` |
| **Queues & Scheduling** | `QueueDriver` | `InMemoryQueueDriver`, `BullMqQueueDriver`, `CronScheduler` | `@spire-ts/queues` |
| **Real-Time / WebSockets** | `RealtimeHub` | `attachSocketIo` (Socket.io), in-memory room hub | `@spire-ts/ws` |
| **Observability / Telemetry** | `http.onRequestComplete` | Hook for OpenTelemetry, Prometheus, Datadog, Sentry | `@spire-ts/http` |
| **Any Third-Party Library** | `spire.json` `externalProviders` | Inject any npm SDK (`Stripe`, `OpenAI`, `Shopify`, `Redis`) directly with zero wrapper | `spire-go` |

---

## Writing a Custom Adapter (Example: Distributed Cache or Auth)

Every SpireJS adapter is a plain TypeScript class implementing one small interface — **no decorators, no `reflect-metadata`, no framework lock-in**:

```ts
import type { AuthAdapter } from '@spire-ts/auth';
import type { ExecutionContext } from '@spire-ts/core';

export class ClerkAuthAdapter implements AuthAdapter<{ userId: string }> {
  async verifyRequest(ctx: ExecutionContext) {
    const token = ctx.headers['authorization']?.replace(/^Bearer\s+/, '');
    if (!token) return null;
    // Verify with Clerk / BetterAuth / Auth0 / Supabase...
    return { userId: 'usr_123' };
  }
}
```

Pass any custom adapter into `createApp(...)`:

```ts
const app = createApp({
  txManager: new DrizzleTransactionManager(db),
  cache: new RedisCacheAdapter(redis),
  storage: new S3StorageAdapter({ bucket: 'uploads', client: s3, ...commands }),
  queueDriver: new BullMqQueueDriver({ connection: redis, Queue, Worker }),
  http: {
    securityHeaders: true,
    cors: { origin: true, credentials: true },
    onRequestComplete: (metric) => prometheusHistogram.observe(metric.durationMs),
  },
});
```

---

## Injecting Arbitrary Third-Party Clients (`spire.json`)

For any SDK that doesn't even need an adapter interface (e.g., `Stripe`, `ShopifyClient`, `Sequelize`), declare the token in `spire.json`:

```json
{
  "externalProviders": ["Stripe", "RedisClient"]
}
```

`spire-go` keeps strict compile-time dependency checking intact and adds strongly typed `providers: { RedisClient: unknown; Stripe: unknown }` to `createApp(...)`.

---

## Testing & Publishing Community Adapters

Use `@spire-ts/adapter-tests` to verify any custom adapter against SpireJS's official v1 contract before publishing it to npm:

```ts
import { runCacheAdapterConformance } from '@spire-ts/adapter-tests';
import { MyCustomCache } from './index.js';

await runCacheAdapterConformance(() => new MyCustomCache());
```

Once verified, open a PR to add your package to the open community directory in [`ECOSYSTEM.md`](../ECOSYSTEM.md) — no core-team merge is needed to ship an SpireJS adapter.
