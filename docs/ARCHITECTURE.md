# Aether Architecture

## Design Principles

1. **Compile-Time Over Runtime Reflection**: Instead of patching `tsc` or shipping `reflect-metadata`, `aether-go` scans TypeScript source files concurrently in Go and emits plain, readable, tree-shakable TypeScript (`app.gen.ts`, `client.gen.ts`, `openapi.json`).
2. **One Source of Truth**: Plain TypeScript interfaces (plus optional JSDoc constraints like `@minLength`, `@minimum`, `@integer`, `@format email`) drive compile-time type safety, inline runtime validators, OpenAPI 3.1 schemas, and the generated frontend RPC client.
3. **Async Context Propagation**: `AsyncLocalStorage` (`AetherContext`) propagates `requestId`, `tenantId`, and active DB transactions (`@Transactional()`) across async call graphs without parameter threading.
4. **Dual-Path HTTP**:
   * **Bun / Deno / Edge**: Native WinterTC `app.fetch(request)` wired directly into `Bun.serve()`.
   * **Node.js**: Zero-allocation `app.dispatch(...)` fast-path writing directly to `ServerResponse` without Undici `Request`/`Response` conversion overhead.
5. **Polyglot via WebAssembly**: `@NativeService({ wasm })` binds compiled Rust/Go/Zig WASM exports into the exact same interface-based DI graph as TypeScript services.

## Build Pipeline

```text
  src/**/*.ts + aether.json
            │
            ▼  (~3–10ms, goroutine-parallel)
       aether-go
            ├── src/generated/app.gen.ts     (Static DI, AOP wrappers, inline validators, routes)
            ├── src/generated/client.gen.ts  (Typed RPC client SDK)
            └── src/generated/openapi.json   (OpenAPI 3.1 specification)
            │
            ▼  (~140ms, native Go tsc)
     TypeScript 7.0+
            │
            ▼
   Bun.serve() / Node 22
```
