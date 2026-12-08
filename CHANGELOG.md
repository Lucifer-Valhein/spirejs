# Changelog

All notable changes to SpireJS are documented in this file.
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-12-09

### Changed
- Rebranded framework to **SpireJS** (`@spire-ts/*`, `spire-go`, `spire.json`, `create-spirejs`) for zero-collision open-source branding across npm and GitHub.

### Added
- `@spire-ts/adapter-tests`: Zero-dependency conformance test kit for verifying community & official implementations of `CacheAdapter`, `StorageAdapter`, `AuthAdapter`, `QueueDriver`, `TransactionManager`, and `RateLimiterAdapter`.
- Open-source community infrastructure: `ROADMAP.md`, `ECOSYSTEM.md`, `CHANGELOG.md`, GitHub Issue/PR templates, and automated npm provenance publish workflow (`.github/workflows/publish.yml`).

## [0.2.0] - 2026-12-08

### Added
- Initial public open-source release of SpireJS.
- Native Go AOT compiler (`spire-go`) with sub-5ms builds, goroutine-parallel TS parser, `dev` watch mode, compile-time DI validation, DTO validators, OpenAPI 3.1 generator, and typed RPC client generator.
- Cross-platform prebuilt `spire-go` binaries (`linux/amd64`, `linux/arm64`, `darwin/amd64`, `darwin/arm64`, `windows/amd64`).
- Dual-runtime `@spire-ts/http` engine (Node 22 zero-allocation `dispatch` + WinterTC `fetch` for `Bun.serve()`), CORS, security headers, static file serving, and `onRequestComplete` telemetry hook.
- Daily-driver adapters: `@spire-ts/auth` (HS256 JWT + `scrypt`), `@spire-ts/data` (Drizzle, Prisma, Kysely, Sequelize, SQLite), `@spire-ts/storage` (Local + S3/R2/MinIO), `@spire-ts/core` (`@Cacheable` with LRU/TTL & Redis), `@spire-ts/queues` (`InMemoryQueueDriver`, `BullMqQueueDriver`, `@Cron`), `@spire-ts/ws` (Socket.io), `@spire-ts/polyglot` (WASM), `@spire-ts/testing`, and `create-spirejs` CLI.
