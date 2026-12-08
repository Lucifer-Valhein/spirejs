# SpireJS

**The Quarkus / Micronaut of TypeScript** — a compile-time AOT, zero-reflection, polyglot enterprise backend framework for **Bun** and **Node.js**, powered by a **native Go AOT compiler** and **TypeScript 7**.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript 7](https://img.shields.io/badge/TypeScript-7.0-3178C6.svg)](https://www.typescriptlang.org/)
[![Go AOT Compiler](https://img.shields.io/badge/Compiler-Go%201.23-00ADD8.svg)](packages/compiler-go)
[![Runtime: Bun & Node 22](https://img.shields.io/badge/Runtime-Bun%20%7C%20Node%2022-black.svg)](packages/http)

---

## Why SpireJS?

Enterprise TypeScript teams shouldn't have to choose between **2016 runtime-reflection bloat** (NestJS + `reflect-metadata` + `class-validator` + Express) and **bare-bones micro-routers** (Hono / Elysia).

SpireJS compiles your entire dependency graph, runtime validators, OpenAPI 3.1 spec, typed RPC client, and AOP wrappers **at build time in ~3ms using a standalone Go binary** — never patching `tsc`, never loading `reflect-metadata`, and running natively on **Bun (`Bun.serve`)** and **Node.js**.

| Feature | NestJS 11 | **SpireJS** |
| :--- | :--- | :--- |
| **Dependency Injection** | Runtime `reflect-metadata` + `@Inject('STRING')` + `@Module()` arrays | **Compile-time Go AOT graph** with **real TypeScript interface injection** |
| **Missing / Circular DI** | Crashes at runtime startup | **Fails at build time** in ~3ms with exact dependency cycle |
| **Validation & OpenAPI** | Duplicate DTO classes + `class-validator` + `@Transform` + `@ApiProperty()` | **Single source of truth**: plain TS interfaces + JSDoc constraints → inline validators + OpenAPI 3.1 + Swagger UI `/docs` |
| **AOP (`@Transactional`, `@RateLimit`)** | Manual `{ transaction }` threading or runtime proxies | **Compile-time AOP wrappers** + native `AsyncLocalStorage` context |
| **Route Metadata (`@Meta`)** | `SetMetadata` + runtime `Reflector` | **Static compile-time metadata** on `ExecutionContext.metadata` |
| **Frontend SDK** | Manual OpenAPI codegen setup | **Auto-generated typed RPC client (`client.gen.ts`)** on every build |
| **Polyglot Hot Paths** | JS/TS only (or manual `node-gyp`) | **First-class `@NativeService({ wasm })`** injects Rust/Go/Zig WASM via TS interfaces |

---

## Measured Benchmarks (10,000 reqs @ 50 concurrency, Linux x86_64)

| Metric | **SpireJS (Bun 1.4.5)** | **SpireJS (Node 22)** | NestJS 11 (Express + ValidationPipe) |
| :--- | :--- | :--- | :--- |
| **Cold Startup** | **`30.1 ms`** (`27.7×` faster) | `135.0 ms` | `833.5 ms` |
| **Idle Memory (RSS)** | **`41.8 MB`** (`51%` less) | `60.7 MB` | `85.7 MB` |
| **`GET /orders/:id`** | **`18,229 req/s`** (`p50: 2.09 ms`) | `10,252 req/s` (`p50: 3.93 ms`) | `3,864 req/s` (`p50: 9.93 ms`) |
| **Validated `POST /orders`** *(nested DTO)* | **`13,931 req/s`** (`p50: 3.14 ms`) | `6,015 req/s` (`p50: 7.85 ms`) | `2,400 req/s` (`p50: 16.84 ms`) |
| **AOT Codegen (51 components, 58 routes)** | **`~7.4 ms`** (`spire-go`) | **`~7.4 ms`** (`spire-go`) | Runtime reflection at startup |

See [benchmarks/README.md](benchmarks/README.md) to reproduce on your own machine.

---

## Code Taste: Zero DTOs, Real Interface DI, Compile-Time AOP & Rust WASM

```ts
// 1. Plain TypeScript interface — generates inline runtime validator + OpenAPI 3.1 + RPC client
export interface CreateOrderInput {
  /** @minimum 1 @integer */
  storeId: number;
  currency: 'USD' | 'EUR';
  /** @minItems 1 */
  items: { /** @nonEmpty */ sku: string; /** @minimum 1 @integer */ priceCents: number; feeBps: number }[];
}

// 2. Polyglot Rust WASM service bound directly to a TypeScript interface
@NativeService({ wasm: './native/pricing_engine.wasm' })
export abstract class RustPricingEngine implements IPricingEngine {
  abstract calculate_payout_cents(priceCents: number, feeBps: number): number;
}

// 3. Interface-based DI + Compile-Time AOP (@Transactional + tenant-scoped @RateLimit)
@Service()
export class OrderService implements IOrderService {
  constructor(
    private readonly repo: IOrderRepository,
    private readonly pricing: IPricingEngine, // <-- Actually runs compiled Rust WASM!
  ) {}

  @RateLimit({ max: 40, windowMs: 1_000, key: 'orders:create' })
  @Transactional()
  async createOrder(input: CreateOrderInput): Promise<OrderRecord> {
    // Transaction & tenantId propagate invisibly via AsyncLocalStorage
    return this.repo.save(input, this.pricing);
  }
}

// 4. Zero-boilerplate controller
@Controller('/orders')
@UseGuards(AuthGuard)
export class OrderController {
  constructor(private readonly orders: IOrderService) {}

  @Post('/')
  @Meta({ permissions: ['orders.write'] })
  create(user: CurrentUser<AuthUser>, body: Body<CreateOrderInput>): Promise<OrderRecord> {
    return this.orders.createOrder(body);
  }
}
```

---

## Quick Start

### Create a New App

```bash
npx create-spirejs my-app
cd my-app
npm install
npm test
npm run start:bun   # or: npm start (Node 22+)
```

### Run This Monorepo Locally

```bash
npm install
npm run build:wasm --workspace=@spire-ts/demo-app   # optional: rebuild Rust WASM demo
npm test
bun test examples/demo-app/dist/test/e2e.test.js  # verify on Bun too
```

---

## Packages

| Package | Description |
| :--- | :--- |
| `packages/compiler-go` | Native Go AOT compiler CLI (`spire-go generate` / `spire-go dev`) — goroutine-parallel TS parser, DI solver, inline validators, OpenAPI 3.1 & RPC client emitter |
| `@spire-ts/core` | Dual-compatible decorators (TC39 Stage 3 & legacy), `AsyncLocalStorage` context, AOT container, AOP (`@Transactional`, `@RateLimit`, `@Cacheable`), `CacheAdapter` (`InMemory` / `Redis`), `SpireLogger` |
| `@spire-ts/http` | Zero-allocation Node fast-path + WinterTC Fetch (`Bun.serve`), CORS, Security Headers, Static Files, `onRequestComplete` telemetry hook, `globalPrefix`, `RawBody`, Guards, Interceptors, ExceptionFilter, Actuator & Swagger UI (`/docs`) |
| `@spire-ts/auth` | Zero-dependency HS256 `JwtService`, scrypt `PasswordHasher`, `BearerJwtAuthAdapter`, and pluggable `AuthAdapter` contract |
| `@spire-ts/config` | Zero-dependency typed `.env` `ConfigService` |
| `@spire-ts/data` | `TransactionManager` adapters for **Drizzle, Prisma, Kysely, Sequelize, and Node 22 SQLite** |
| `@spire-ts/storage` | Pluggable `StorageAdapter` (`LocalStorageAdapter` + S3/R2/MinIO `S3StorageAdapter`) |
| `@spire-ts/queues` | `@Processor` / `@Job` + `BullMqQueueDriver`, `InMemoryQueueDriver`, and 5-field `CronScheduler` (`@Cron`) |
| `@spire-ts/ws` | `@WebSocketGateway` / `@SubscribeMessage` + `RealtimeHub` + `attachSocketIo` bridge |
| `@spire-ts/polyglot` | Zero-dependency WebAssembly service loader for Rust / Go / Zig modules |
| `@spire-ts/testing` | Zero-socket in-process `createTestClient(app)` harness |
| `@spire-ts/adapter-tests` | Zero-dependency conformance test kit for verifying community & official adapters |
| `create-spirejs` | Zero-dependency project scaffolder CLI |

---

## Documentation & Community

* [Architecture Deep Dive](docs/ARCHITECTURE.md)
* [Adapter Authoring Guide](docs/ADAPTERS.md)
* [Adapter Ecosystem & Community Registry](ECOSYSTEM.md)
* [Roadmap](ROADMAP.md)
* [Changelog](CHANGELOG.md)
* [Benchmarks](benchmarks/README.md)
* [Contributing Guide](CONTRIBUTING.md)
* [Security Policy](SECURITY.md)
* [License (MIT)](LICENSE)
