# Changelog

All notable changes to Aether are documented in this file.
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- `@aether/adapter-tests`: Zero-dependency conformance test kit for verifying community & official implementations of `CacheAdapter`, `StorageAdapter`, `AuthAdapter`, `QueueDriver`, `TransactionManager`, and `RateLimiterAdapter`.
- Open-source community infrastructure: `ROADMAP.md`, `ECOSYSTEM.md`, `CHANGELOG.md`, GitHub Issue/PR templates, and automated npm provenance publish workflow (`.github/workflows/publish.yml`).

## [0.2.0] - 2026-12-08

### Added
- Initial public open-source release of Aether.
- Native Go AOT compiler (`aether-go`) with sub-5ms builds, goroutine-parallel TS parser, `dev` watch mode, compile-time DI validation, DTO validators, OpenAPI 3.1 generator, and typed RPC client generator.
- Cross-platform prebuilt `aether-go` binaries (`linux/amd64`, `linux/arm64`, `darwin/amd64`, `darwin/arm64`, `windows/amd64`).
- Dual-runtime `@aether/http` engine (Node 22 zero-allocation `dispatch` + WinterTC `fetch` for `Bun.serve()`), CORS, security headers, static file serving, and `onRequestComplete` telemetry hook.
- Daily-driver adapters: `@aether/auth` (HS256 JWT + `scrypt`), `@aether/data` (Drizzle, Prisma, Kysely, Sequelize, SQLite), `@aether/storage` (Local + S3/R2/MinIO), `@aether/core` (`@Cacheable` with LRU/TTL & Redis), `@aether/queues` (`InMemoryQueueDriver`, `BullMqQueueDriver`, `@Cron`), `@aether/ws` (Socket.io), `@aether/polyglot` (WASM), `@aether/testing`, and `create-aether` CLI.
