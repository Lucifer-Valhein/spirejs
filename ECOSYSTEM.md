# Aether Adapter Ecosystem & Stability Contract

Aether is designed to be **truly open-source without core-team bottlenecks**: anyone can build, test, and publish a standalone npm adapter for any database, auth provider, queue, cache, storage backend, or telemetry system—without needing permission or a merge into Aether core.

---

## 1. Stable Adapter Contracts (v1 Surface)

Core adapter interfaces are intentionally tiny and duck-typed so community packages have **zero lock-in** and rarely break across versions:

| Contract | Package | Conformance Test Helper (`@aether/adapter-tests`) |
| :--- | :--- | :--- |
| `TransactionManager` | `@aether/core` | `runTransactionManagerConformance()` |
| `CacheAdapter` | `@aether/core` | `runCacheAdapterConformance()` |
| `RateLimiterAdapter` | `@aether/core` | `runRateLimiterConformance()` |
| `AuthAdapter<TUser>` | `@aether/auth` | `runAuthAdapterConformance()` |
| `StorageAdapter` | `@aether/storage` | `runStorageAdapterConformance()` |
| `QueueDriver` | `@aether/queues` | `runQueueDriverConformance()` |
| `http.onRequestComplete` | `@aether/http` | Standard callback hook (`RequestMetric`) |

---

## 2. Verify Your Adapter in 5 Lines

Install `@aether/adapter-tests` as a devDependency and run the conformance suite inside `node:test`, `bun:test`, Vitest, or Jest:

```ts
import { runCacheAdapterConformance } from '@aether/adapter-tests';
import { MyUpstashCacheAdapter } from './index.js';

const report = await runCacheAdapterConformance(
  () => new MyUpstashCacheAdapter({ url: process.env.UPSTASH_URL! }),
);
console.log(`Passed ${report.passed}/${report.total} checks`);
```

---

## 3. Built-In Official Adapters

| Category | Adapter | Package | Notes |
| :--- | :--- | :--- | :--- |
| Database / ORM | `DrizzleTransactionManager` | `@aether/data` | Duck-typed `db.transaction()` |
| Database / ORM | `PrismaTransactionManager` | `@aether/data` | Duck-typed `prisma.$transaction()` |
| Database / ORM | `KyselyTransactionManager` | `@aether/data` | Duck-typed `db.transaction().execute()` |
| Database / ORM | `SequelizeTransactionManager` | `@aether/data` | Managed transaction bridge |
| Database / ORM | `SqliteTransactionManager` | `@aether/data` | Zero-dep Node 22 `node:sqlite` |
| Cache | `InMemoryCacheAdapter` | `@aether/core` | Bounded LRU + TTL |
| Cache | `RedisCacheAdapter` | `@aether/core` | Compatible with `ioredis` & `node-redis` |
| Rate Limit | `InMemoryRateLimiter` | `@aether/core` | Sliding-window, tenant-aware |
| Auth | `BearerJwtAuthAdapter` / `JwtService` / `PasswordHasher` | `@aether/auth` | Zero-dep HS256 + `scrypt` |
| Storage | `LocalStorageAdapter` | `@aether/storage` | Path-traversal-safe local disk |
| Storage | `S3StorageAdapter` | `@aether/storage` | AWS S3, Cloudflare R2, MinIO, Spaces |
| Queues | `InMemoryQueueDriver` | `@aether/queues` | Zero-dep retryable local queue |
| Queues | `BullMqQueueDriver` | `@aether/queues` | Duck-typed BullMQ bridge |
| WebSockets | `RealtimeHub` / `attachSocketIo` | `@aether/ws` | Rooms + Socket.io bridge |

---

## 4. Community Adapters (Open Registry)

Built an Aether adapter for TypeORM, Mongoose, Clerk, BetterAuth, Auth0, Supabase, Upstash Redis, RabbitMQ, AWS SQS, OpenTelemetry, or Prometheus?

**How to get listed:**
1. Implement the matching interface from the table above (see [`docs/ADAPTERS.md`](./docs/ADAPTERS.md)).
2. Verify it with `@aether/adapter-tests`.
3. Open a PR adding a row to the table below (or open an [Adapter Proposal issue](https://github.com/Lucifer-Valhein/aether/issues/new?template=adapter_proposal.yml)).

| Category | Adapter | Maintainer | Conformance Verified |
| :--- | :--- | :--- | :--- |
| *Wanted* | OpenTelemetry (`onRequestComplete` + trace context) | *Open for contribution* | — |
| *Wanted* | Redis Sliding-Window `RateLimiterAdapter` | *Open for contribution* | — |
| *Wanted* | TypeORM `TransactionManager` | *Open for contribution* | — |
| *Wanted* | BetterAuth / Clerk `AuthAdapter` | *Open for contribution* | — |
| *Wanted* | RabbitMQ / AWS SQS `QueueDriver` | *Open for contribution* | — |
| *Wanted* | Google Cloud Storage / Azure Blob `StorageAdapter` | *Open for contribution* | — |
