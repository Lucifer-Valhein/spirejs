import type { AetherApp, ServerHandle } from './types.js';
import { startNodeServer } from './adapters/node.js';
import { startBunServer } from './adapters/bun.js';

export interface StartServerOptions {
  port?: number;
  hostname?: string;
  runtime?: 'auto' | 'node' | 'bun';
}

export async function startServer(
  app: AetherApp,
  options: StartServerOptions = {},
): Promise<ServerHandle> {
  const port = options.port ?? 3000;
  const hostname = options.hostname ?? '127.0.0.1';
  const mode = options.runtime ?? 'auto';

  const hasBun = typeof (globalThis as Record<string, unknown>).Bun !== 'undefined';
  if (mode === 'bun' || (mode === 'auto' && hasBun)) {
    return startBunServer(app, { port, hostname });
  }
  return startNodeServer(app, { port, hostname });
}

/**
 * Registers SIGTERM and SIGINT listeners to gracefully close HTTP connections,
 * stop cron timers, drain queues, and destroy DI lifecycle hooks.
 */
export function enableGracefulShutdown(handle: ServerHandle, onShutdown?: () => void): () => void {
  let shuttingDown = false;
  const trigger = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void handle
      .close()
      .then(() => onShutdown?.())
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', trigger);
  process.on('SIGINT', trigger);
  return () => {
    process.off('SIGTERM', trigger);
    process.off('SIGINT', trigger);
  };
}
