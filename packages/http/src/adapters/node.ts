import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BadRequestError, HttpError } from '@aether/core';
import type { AetherApp, ServerHandle } from '../types.js';

function readNodeBodyBuffer(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let exceeded = false;
    req.on('data', (chunk: Buffer | string) => {
      if (exceeded) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      total += buf.length;
      if (total > maxBytes) {
        exceeded = true;
        reject(new HttpError(413, 'PAYLOAD_TOO_LARGE', `Body exceeds ${maxBytes} bytes limit`));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (exceeded) return;
      if (chunks.length === 0) resolve(Buffer.alloc(0));
      else if (chunks.length === 1) resolve(chunks[0]!);
      else resolve(Buffer.concat(chunks, total));
    });
    req.on('error', reject);
  });
}

function parseUrlEncoded(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const params = new URLSearchParams(text);
  params.forEach((v, k) => {
    out[k] = v;
  });
  return out;
}

/**
 * Zero-allocation Node.js HTTP fast-path adapter.
 * Supports RawBody (for Shopify/Stripe webhook HMAC verification), JSON, urlencoded,
 * configurable payload limits, and lazy Web Standard Request construction.
 */
export async function startNodeServer(
  app: AetherApp,
  options: { port: number; hostname: string },
): Promise<ServerHandle> {
  await app.init();

  const maxBodyBytes = app.options.maxBodyBytes ?? 50 * 1024 * 1024; // 50MB default

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const rawHeaders = req.headers;
      const headers: Record<string, string> = {};
      for (const key in rawHeaders) {
        const val = rawHeaders[key];
        if (typeof val === 'string') headers[key] = val;
        else if (Array.isArray(val)) headers[key] = val.join(', ');
      }

      const method = req.method ?? 'GET';
      const rawUrl = req.url ?? '/';

      let rawBuf: Buffer | undefined;
      const readRawBody = async (): Promise<Buffer> => {
        if (rawBuf !== undefined) return rawBuf;
        if (method === 'GET' || method === 'HEAD') {
          rawBuf = Buffer.alloc(0);
          return rawBuf;
        }
        rawBuf = await readNodeBodyBuffer(req, maxBodyBytes);
        return rawBuf;
      };

      let bodyRead = false;
      let cachedBody: unknown = undefined;

      const readBody = async (): Promise<unknown> => {
        if (bodyRead) return cachedBody;
        bodyRead = true;
        if (method === 'GET' || method === 'HEAD') return undefined;
        const buf = await readRawBody();
        if (buf.length === 0) return undefined;
        const text = buf.toString('utf8');
        const ct = headers['content-type'] ?? '';
        if (ct.includes('application/x-www-form-urlencoded')) {
          cachedBody = parseUrlEncoded(text);
          return cachedBody;
        }
        if (
          ct.includes('application/json') ||
          text.charCodeAt(0) === 123 ||
          text.charCodeAt(0) === 91
        ) {
          try {
            cachedBody = JSON.parse(text);
            return cachedBody;
          } catch {
            throw new BadRequestError('Malformed JSON request body');
          }
        }
        cachedBody = text;
        return cachedBody;
      };

      const getRawRequest = (): Request => {
        const host = headers['host'] ?? `${options.hostname}:${options.port}`;
        return new Request(`http://${host}${rawUrl}`, {
          method,
          headers,
          ...(rawBuf && rawBuf.length > 0 && method !== 'GET' && method !== 'HEAD'
            ? { body: new Uint8Array(rawBuf) }
            : {}),
        });
      };

      const result = await app.dispatch({
        method,
        rawUrl,
        headers,
        readBody,
        readRawBody,
        getRawRequest,
      });

      if (result.rawResponse) {
        const webRes = result.rawResponse;
        res.statusCode = webRes.status;
        for (const [k, v] of Object.entries(result.headers)) {
          res.setHeader(k, v);
        }
        webRes.headers.forEach((v, k) => res.setHeader(k, v));
        const buf = await webRes.arrayBuffer();
        res.end(Buffer.from(buf));
        return;
      }

      res.writeHead(result.status, result.headers);
      res.end(result.body ?? undefined);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          error: 'INTERNAL_SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Unhandled server error',
        }),
      );
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.hostname, () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const boundPort = addr.port;
  const url = `http://${options.hostname}:${boundPort}`;

  return {
    runtime: 'node',
    url,
    port: boundPort,
    rawServer: server,
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await app.destroy();
    },
  };
}
