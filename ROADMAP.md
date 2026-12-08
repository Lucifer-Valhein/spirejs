# Aether Roadmap

Aether's philosophy is simple: **keep the compiler and core tiny, fast, and zero-reflection; let the open-source ecosystem own third-party adapters via stable contracts.**

---

## v0.2 (Shipped)
- [x] Native Go AOT compiler (`aether-go`) with goroutine-parallel TypeScript parser & `dev` watch mode
- [x] Compile-time DI validation (missing, circular, ambiguous bindings) + `externalProviders` via `aether.json`
- [x] Compile-time DTO validators (`enum`, `Partial`, `Pick`, `Omit`, `Record`, intersections, JSDoc constraints)
- [x] Zero-allocation Node 22 HTTP engine + WinterTC Fetch (`Bun.serve()`) runtime parity
- [x] Auto-generated OpenAPI 3.1 (`openapi.json`), Swagger UI (`/docs`), and end-to-end typed RPC client (`client.gen.ts`)
- [x] Daily-driver built-in adapters: Drizzle, Prisma, Kysely, Sequelize, SQLite, HS256 JWT + scrypt Auth, Local/S3 Storage, In-Memory & Redis `@Cacheable`, BullMQ & In-Memory Queues, `@Cron`, Socket.io WebSockets, Rust/Go/Zig WASM polyglot services
- [x] Cross-platform `aether-go` release binaries (Linux, macOS, Windows)
- [x] `@aether/adapter-tests` zero-dependency conformance test kit

---

## v0.3 — Distribution & Developer Experience (Next)
- [ ] **npm Registry Publication** under an official scoped namespace with `--provenance`
- [ ] **Zero-Go CLI Wrapper**: platform-specific optional npm binary packages for `aether-go` (esbuild / Biome pattern)
- [ ] **`create-aether-app` Interactive Templates**: minimal API, Drizzle + Postgres, Bun + SQLite, Polyglot Rust WASM
- [ ] **Streaming & SSE Support**: `@Sse()` Server-Sent Events and chunked stream responses in `@aether/http`
- [ ] **Multipart File Upload Parser**: zero-dependency `multipart/form-data` helper wired directly to `StorageAdapter`
- [ ] **Compiler Diagnostics Polish**: source-mapped line/column caret diagnostics in `aether-go`

---

## v0.4 — Edge, Observability & Ecosystem
- [ ] **OpenTelemetry First-Class Adapter** built on `http.onRequestComplete` + `AetherContext` trace propagation
- [ ] **Cloudflare Workers / Deno Deploy Entrypoint** (exporting `app.fetch` directly with zero Node shims)
- [ ] **Incremental AOT Compilation Cache** in `aether-go` for 1,000+ file monorepos
- [ ] **Documentation Site** (GitHub Pages with interactive guides and reproducible benchmarks)

---

## v1.0 — Frozen Core & Adapter Contract Stability
- [ ] Freeze v1 adapter contracts (`TransactionManager`, `CacheAdapter`, `RateLimiterAdapter`, `AuthAdapter`, `StorageAdapter`, `QueueDriver`)
- [ ] Formal SemVer compatibility guarantees across compiler and runtime packages
- [ ] Governance charter & multi-maintainer release process

---

Want to help build an item above or ship a community adapter? Check [`ECOSYSTEM.md`](./ECOSYSTEM.md), [`CONTRIBUTING.md`](./CONTRIBUTING.md), or our [`good first issue`](https://github.com/Lucifer-Valhein/aether/labels/good%20first%20issue) list!
