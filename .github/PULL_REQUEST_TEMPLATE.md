## Summary

<!-- Describe what this PR changes and why. Link any related issues: Fixes #123 -->

## Type of Change

- [ ] Bug fix
- [ ] New feature / compiler improvement
- [ ] Built-in adapter or `@spire-ts/adapter-tests`
- [ ] Community adapter listing (`ECOSYSTEM.md`)
- [ ] Documentation / benchmarks

## Verification

- [ ] `npm test` passes locally (Go compiler tests, TypeScript 7 build, `@spire-ts/adapter-tests`, Node 22 E2E)
- [ ] `bun test examples/demo-app/dist/test/e2e.test.js` passes (if touching runtime/HTTP/compiler)
- [ ] Zero runtime reflection (`reflect-metadata`) or heavy core dependencies introduced
- [ ] Updated docs (`README.md`, `docs/ADAPTERS.md`, or `ECOSYSTEM.md`) if public APIs changed
