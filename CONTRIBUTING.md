# Contributing to SpireJS

Thank you for your interest in contributing to **SpireJS**!

## Prerequisites

* **Node.js `>= 22`** (or **Bun `>= 1.4`**)
* **Go `>= 1.23`** (for `packages/compiler-go`)
* **Rust + `wasm32-unknown-unknown`** (optional — only needed to rebuild the demo WASM crate)

## Development Setup

```bash
npm install
npm test
```

`npm test` runs:
1. Go AOT compiler unit tests (`go test -v ./...`)
2. Native `spire-go` binary compilation
3. TypeScript 7 compilation across all `@spire-ts/*` packages
4. Go AOT codegen on `examples/demo-app`
5. Full-stack E2E tests (runnable on both Node 22 and Bun)

## Architecture Guidelines

1. **Zero `reflect-metadata` in runtime core**: All DI wiring, validation, OpenAPI, and AOP wrapping must be emitted statically by `packages/compiler-go`.
2. **Never patch `tsc`**: Keep `spire-go` a standalone CLI emitting standard `.gen.ts` files so TypeScript 7, Bun, Node, Vite, and IDEs stay 100% compatible.
3. **Runtime-agnostic HTTP**: Keep `@spire-ts/http` compliant with both the zero-allocation Node.js fast-path (`app.dispatch`) and WinterTC Fetch (`app.fetch`) for `Bun.serve()`, Deno, and Edge.
4. **Tests required**: Every compiler feature needs a Go unit test in `packages/compiler-go/compiler_test.go`, and every runtime feature needs an E2E test.
