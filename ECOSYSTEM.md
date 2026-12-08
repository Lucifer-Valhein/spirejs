# SpireJS Adapter Ecosystem & Stability Contract

SpireJS is designed to be **truly open-source without core-team bottlenecks**: anyone can build, test, and publish a standalone npm adapter for any database, auth provider, queue, cache, storage backend, or telemetry system—without needing permission or a merge into SpireJS core.

---

## 1. Stable Adapter Contracts (v1 Surface)

Core adapter interfaces are intentionally tiny and duck-typed so community packages have **zero lock-in** and rarely break across versions:

| Contract | Package | Conformance Test Helper (`@spirejs/adapter-tests`) |
| :--- | :--- | :--- |
| `TransactionManager` | `@spirejs/core` | `runTransactionManagerConformance()` |
| `CacheAdapter` | `@spirejs/core` | `runCacheAdapterConformance()` |
| `RateLimiterAdapter` | `@spirejs/core` | `runRateLimiterConformance()` |
| `AuthAdapter<TUser>` | `@spirejs/auth` | `runAuthAdapterConformance()` |
| `StorageAdapter` | `@spirejs/storage` | `runStorageAdapterConformance()` |
| `QueueDriver` | `@spirejs/queues` | `runQueueDriverConformance()` |
| `http.onRequestComplete` | `@spirejs/http` | Standard callback hook (`RequestMetric`) |

---

## 2. Verify Your Adapter in 5 Lines

Install `@spirejs/adapter-tests` as a devDependency and run the conformance suite inside `node:test`, `bun:test`, Vitest, or Jest:

```ts
import { runCacheAdapterConformance } from '@spirejs/adapter-tests';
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
| Database / ORM | `DrizzleTransactionManager` | `@spirejs/data` | Duck-typed `db.transaction()` |
| Database / ORM | `PrismaTransactionManager` | `@spirejs/data` | Duck-typed `prisma.$transaction()` |
| Database / ORM | `KyselyTransactionManager` | `@spirejs/data` | Duck-typed `db.transaction().execute()` |
| Database / ORM | `SequelizeTransactionManager` | `@spirejs/data` | Managed transaction bridge |
| Database / ORM | `SqliteTransactionManager` | `@spirejs/data` | Zero-dep Node 22 `node:sqlite` |
| Cache | `InMemoryCacheAdapter` | `@spirejs/core` | Bounded LRU + TTL |
| Cache | `RedisCacheAdapter` | `@spirejs/core` | Compatible with `ioredis` & `node-redis` |
| Rate Limit | `InMemoryRateLimiter` | `@spirejs/core` | Sliding-window, tenant-aware |
| Auth | `BearerJwtAuthAdapter` / `JwtService` / `PasswordHasher` | `@spirejs/auth` | Zero-dep HS256 + `scrypt` |
| Storage | `LocalStorageAdapter` | `@spirejs/storage` | Path-traversal-safe local disk |
| Storage | `S3StorageAdapter` | `@spirejs/storage` | AWS S3, Cloudflare R2, MinIO, Spaces |
| Queues | `InMemoryQueueDriver` | `@spirejs/queues` | Zero-dep retryable local queue |
| Queues | `BullMqQueueDriver` | `@spirejs/queues` | Duck-typed BullMQ bridge |
| WebSockets | `RealtimeHub` / `attachSocketIo` | `@spirejs/ws` | Rooms + Socket.io bridge |

---

## 4. Community Adapters (Open Registry)

Built an SpireJS adapter for TypeORM, Mongoose, Clerk, BetterAuth, Auth0, Supabase, Upstash Redis, RabbitMQ, AWS SQS, OpenTelemetry, or Prometheus?

**How to get listed:**
1. Implement the matching interface from the table above (see [`docs/ADAPTERS.md`](./docs/ADAPTERS.md)).
2. Verify it with `@spirejs/adapter-tests`.
3. Open a PR adding a row to the table below (or open an [Adapter Proposal issue](https://github.com/Lucifer-Valhein/spirejs/issues/new?template=adapter_proposal.yml)).

| Category | Adapter | Maintainer | Conformance Verified |
| :--- | :--- | :--- | :--- |
| *Wanted* | OpenTelemetry (`onRequestComplete` + trace context) | *Open for contribution* | — |
| *Wanted* | Redis Sliding-Window `RateLimiterAdapter` | *Open for contribution* | — |
| *Wanted* | TypeORM `TransactionManager` | *Open for contribution* | — |
| *Wanted* | BetterAuth / Clerk `AuthAdapter` | *Open for contribution* | — |
| *Wanted* | RabbitMQ / AWS SQS `QueueDriver` | *Open for contribution* | — |
| *Wanted* | Google Cloud Storage / Azure Blob `StorageAdapter` | *Open for contribution* | — |
