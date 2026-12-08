import type { AetherApp, ServerHandle } from '../types.js';

interface BunServeInstance {
  port: number;
  hostname: string;
  stop(closeActiveConnections?: boolean): void;
}

interface BunGlobal {
  serve(options: {
    port: number;
    hostname: string;
    fetch(request: Request): Response | Promise<Response>;
  }): BunServeInstance;
}

/**
 * Native Bun.serve() adapter — zero Express/Fastify overhead.
 * Directly passes Aether's WinterTC Fetch handler to Bun's native HTTP server.
 */
export async function startBunServer(
  app: AetherApp,
  options: { port: number; hostname: string },
): Promise<ServerHandle> {
  const bun = (globalThis as unknown as { Bun?: BunGlobal }).Bun;
  if (!bun) {
    throw new Error('[Aether] Bun runtime was requested, but globalThis.Bun is not available.');
  }

  await app.init();

  const server = bun.serve({
    port: options.port,
    hostname: options.hostname,
    fetch: (req: Request) => app.fetch(req),
  });

  const url = `http://${server.hostname}:${server.port}`;
  return {
    runtime: 'bun',
    url,
    port: server.port,
    rawServer: server,
    async close() {
      server.stop(true);
      await app.destroy();
    },
  };
}
