import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export interface WasmServiceMeta {
  readonly wasmPath: string;
  readonly exports: string[];
}

function resolveWasmFile(wasmPath: string, baseDir: string): string {
  const candidates = [resolve(baseDir, wasmPath), resolve(process.cwd(), wasmPath)];
  let cursor = baseDir;
  for (let i = 0; i < 4; i++) {
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
    candidates.push(resolve(cursor, wasmPath));
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

/**
 * Loads a WebAssembly binary (compiled from Rust, Go, Zig, or C) synchronously
 * and returns a typed proxy object whose methods delegate directly to WASM exports.
 *
 * Works identically on Node.js, Bun, and Deno with zero native addon ABI issues.
 */
export function loadWasmService<T extends object>(
  wasmPath: string,
  baseDir: string = process.cwd(),
): T & { readonly __aether_wasm: WasmServiceMeta } {
  const absolutePath = resolveWasmFile(wasmPath, baseDir);
  const bytes = readFileSync(absolutePath);
  const module = new WebAssembly.Module(bytes);
  const instance = new WebAssembly.Instance(module, {});
  const exportsObj = instance.exports;

  const service: Record<string, unknown> = {
    __aether_wasm: {
      wasmPath: absolutePath,
      exports: Object.keys(exportsObj),
    } satisfies WasmServiceMeta,
  };

  for (const [name, fn] of Object.entries(exportsObj)) {
    if (typeof fn === 'function') {
      service[name] = fn;
    }
  }

  return service as T & { readonly __aether_wasm: WasmServiceMeta };
}
