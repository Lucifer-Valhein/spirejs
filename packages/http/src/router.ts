import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import {
  AetherContainer,
  AetherContext,
  BadRequestError,
  ForbiddenError,
  HttpError,
  RateLimitError,
  type AetherInterceptor,
  type ExecutionContext,
} from '@aether/core';
import { swaggerUiHtml } from './responses.js';
import type {
  AetherApp,
  AetherAppOptions,
  CorsOptions,
  DispatchInput,
  DispatchResult,
  HttpMethod,
  RouteDefinition,
  SecurityHeadersOptions,
} from './types.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
};

function buildSecurityHeaders(
  cfg: boolean | SecurityHeadersOptions | undefined,
): Record<string, string> {
  if (cfg === false) return {};
  const opts: SecurityHeadersOptions = typeof cfg === 'object' ? cfg : {};
  const out: Record<string, string> = {};
  if (opts.contentTypeNoSniff !== false) out['x-content-type-options'] = 'nosniff';
  if (opts.frameOptions !== false) out['x-frame-options'] = opts.frameOptions ?? 'DENY';
  if (opts.referrerPolicy !== false) {
    out['referrer-policy'] = opts.referrerPolicy ?? 'strict-origin-when-cross-origin';
  }
  if (opts.hsts) {
    out['strict-transport-security'] =
      typeof opts.hsts === 'string' ? opts.hsts : 'max-age=31536000; includeSubDomains';
  }
  return out;
}

interface CompiledDynamicRoute {
  def: RouteDefinition;
  segments: string[];
  paramIndices: { idx: number; name: string }[];
}

function normalizePath(path: string): string {
  if (path === '' || path === '/') return '/';
  let start = 0;
  let end = path.length;
  while (start < end && path.charCodeAt(start) === 47) start++;
  while (end > start && path.charCodeAt(end - 1) === 47) end--;
  return start === end ? '/' : '/' + path.slice(start, end);
}

function applyGlobalPrefix(path: string, opts?: AetherAppOptions['globalPrefix']): string {
  const norm = normalizePath(path);
  if (!opts || !opts.prefix) return norm;
  const excluded = (opts.exclude ?? []).map(normalizePath);
  if (excluded.includes(norm)) return norm;
  const pref = normalizePath(opts.prefix);
  return norm === '/' ? pref : `${pref}${norm}`;
}

function parseQueryString(qs: string): Record<string, string> {
  const query: Record<string, string> = {};
  if (!qs) return query;
  let start = 0;
  while (start <= qs.length) {
    let amp = qs.indexOf('&', start);
    if (amp === -1) amp = qs.length;
    if (amp > start) {
      const eq = qs.indexOf('=', start);
      if (eq !== -1 && eq < amp) {
        const key = decodeURIComponent(qs.slice(start, eq).replace(/\+/g, ' '));
        const val = decodeURIComponent(qs.slice(eq + 1, amp).replace(/\+/g, ' '));
        query[key] = val;
      } else {
        const key = decodeURIComponent(qs.slice(start, amp).replace(/\+/g, ' '));
        query[key] = '';
      }
    }
    start = amp + 1;
  }
  return query;
}

function splitPathAndQuery(rawUrl: string): { pathname: string; queryStr: string } {
  let pathStart = 0;
  if (rawUrl.charCodeAt(0) !== 47) {
    const schemeIdx = rawUrl.indexOf('://');
    if (schemeIdx !== -1) {
      const slashIdx = rawUrl.indexOf('/', schemeIdx + 3);
      pathStart = slashIdx === -1 ? rawUrl.length : slashIdx;
    }
  }
  const qIdx = rawUrl.indexOf('?', pathStart);
  if (qIdx === -1) {
    return { pathname: normalizePath(rawUrl.slice(pathStart)), queryStr: '' };
  }
  return {
    pathname: normalizePath(rawUrl.slice(pathStart, qIdx)),
    queryStr: rawUrl.slice(qIdx + 1),
  };
}

function buildCorsHeaders(
  corsConfig: boolean | CorsOptions | undefined,
  reqHeaders: Record<string, string>,
): Record<string, string> {
  if (!corsConfig) return {};
  const opts: CorsOptions = corsConfig === true ? { origin: true } : corsConfig;
  const reqOrigin = reqHeaders['origin'];
  const out: Record<string, string> = {};

  if (opts.origin === true || opts.origin === undefined) {
    out['access-control-allow-origin'] = reqOrigin || '*';
    if (reqOrigin) out['vary'] = 'Origin';
  } else if (typeof opts.origin === 'string') {
    out['access-control-allow-origin'] = opts.origin;
  } else if (Array.isArray(opts.origin) && reqOrigin && opts.origin.includes(reqOrigin)) {
    out['access-control-allow-origin'] = reqOrigin;
    out['vary'] = 'Origin';
  } else if (typeof opts.origin === 'function' && reqOrigin && opts.origin(reqOrigin)) {
    out['access-control-allow-origin'] = reqOrigin;
    out['vary'] = 'Origin';
  }

  if (opts.credentials) {
    out['access-control-allow-credentials'] = 'true';
  }
  if (opts.methods && opts.methods.length > 0) {
    out['access-control-allow-methods'] = opts.methods.join(', ');
  } else {
    out['access-control-allow-methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
  }
  if (opts.allowedHeaders && opts.allowedHeaders.length > 0) {
    out['access-control-allow-headers'] = opts.allowedHeaders.join(', ');
  } else if (reqHeaders['access-control-request-headers']) {
    out['access-control-allow-headers'] = reqHeaders['access-control-request-headers'];
  }
  if (opts.exposedHeaders && opts.exposedHeaders.length > 0) {
    out['access-control-expose-headers'] = opts.exposedHeaders.join(', ');
  }
  if (opts.maxAge !== undefined) {
    out['access-control-max-age'] = String(opts.maxAge);
  }
  return out;
}

function makeJsonResult(
  bodyObj: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): DispatchResult {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    ...extraHeaders,
  };
  const requestId = AetherContext.requestId();
  if (requestId) {
    headers['x-request-id'] = requestId;
  }
  return {
    status,
    headers,
    body: JSON.stringify(bodyObj),
  };
}

const EMPTY_PARAMS: Record<string, string> = Object.freeze({});
const EMPTY_QUERY: Record<string, string> = Object.freeze({});

export function createAetherApp(config: {
  container: AetherContainer;
  routes: RouteDefinition[];
  openApiSpec: Record<string, unknown>;
  options?: AetherAppOptions;
}): AetherApp {
  const { container, openApiSpec } = config;
  const options: AetherAppOptions = config.options ?? {};

  const staticRoutes = new Map<string, RouteDefinition>();
  const dynamicByMethod = new Map<string, CompiledDynamicRoute[]>();
  const normalizedRoutes: RouteDefinition[] = [];

  for (const rawDef of config.routes) {
    const fullPath = applyGlobalPrefix(rawDef.path, options.globalPrefix);
    const def: RouteDefinition = { ...rawDef, path: fullPath };
    normalizedRoutes.push(def);

    if (!fullPath.includes(':')) {
      staticRoutes.set(`${def.method} ${fullPath}`, def);
    } else {
      const segments = fullPath.slice(1).split('/');
      const paramIndices: { idx: number; name: string }[] = [];
      for (let i = 0; i < segments.length; i++) {
        if (segments[i]!.startsWith(':')) {
          paramIndices.push({ idx: i, name: segments[i]!.slice(1) });
        }
      }
      const list = dynamicByMethod.get(def.method) ?? [];
      list.push({ def, segments, paramIndices });
      dynamicByMethod.set(def.method, list);
    }
  }

  const startedAt = Date.now();
  const cachedOpenApiJson = JSON.stringify(openApiSpec);
  const cachedSwaggerHtml = swaggerUiHtml('/openapi.json');
  const secHeaders = buildSecurityHeaders(options.securityHeaders);
  const staticRoot = options.staticFiles ? resolve(options.staticFiles.rootDir) : undefined;
  const staticPrefix = options.staticFiles
    ? normalizePath(options.staticFiles.prefix ?? '/static')
    : undefined;
  const staticCacheControl = options.staticFiles?.cacheControl ?? 'public, max-age=3600';
  const runtimeName =
    typeof (globalThis as Record<string, unknown>).Bun !== 'undefined' ? 'bun' : 'node';

  function matchDynamic(
    method: string,
    pathname: string,
  ): { route: RouteDefinition; params: Record<string, string> } | undefined {
    const candidates = dynamicByMethod.get(method);
    if (!candidates || pathname === '/') return undefined;

    const incoming = pathname.slice(1).split('/');
    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c]!;
      if (cand.segments.length !== incoming.length) continue;

      let matched = true;
      for (let i = 0; i < cand.segments.length; i++) {
        const exp = cand.segments[i]!;
        if (exp.charCodeAt(0) !== 58 && exp !== incoming[i]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        const params: Record<string, string> = {};
        for (let p = 0; p < cand.paramIndices.length; p++) {
          const pi = cand.paramIndices[p]!;
          const rawVal = incoming[pi.idx]!;
          params[pi.name] = rawVal.includes('%') ? decodeURIComponent(rawVal) : rawVal;
        }
        return { route: cand.def, params };
      }
    }
    return undefined;
  }

  const dispatch = async (input: DispatchInput): Promise<DispatchResult> => {
    const reqStart = options.onRequestComplete ? performance.now() : 0;
    const requestId = input.headers['x-request-id'];
    const tenantId = input.headers['x-tenant-id'];
    const baseHeaders = { ...secHeaders, ...buildCorsHeaders(options.cors, input.headers) };

    return AetherContext.run({ requestId, tenantId }, async () => {
      const method = input.method.toUpperCase() as HttpMethod | 'OPTIONS';
      const { pathname, queryStr } = splitPathAndQuery(input.rawUrl);
      let matchedController: string | undefined;
      let matchedAction: string | undefined;

      const finish = (res: DispatchResult): DispatchResult => {
        if (options.onRequestComplete) {
          options.onRequestComplete({
            method,
            path: pathname,
            status: res.status,
            durationMs: performance.now() - reqStart,
            requestId: AetherContext.requestId(),
            tenantId,
            controller: matchedController,
            action: matchedAction,
          });
        }
        return res;
      };

      // Automatic CORS preflight handling
      if (method === 'OPTIONS' && options.cors) {
        return finish({ status: 204, headers: baseHeaders, body: null });
      }

      // Built-in Static File Serving (path-traversal safe)
      if (method === 'GET' && staticRoot && staticPrefix && pathname.startsWith(staticPrefix + '/')) {
        const rel = pathname.slice(staticPrefix.length + 1);
        const full = resolve(staticRoot, rel);
        if (full.startsWith(staticRoot + sep) && existsSync(full) && statSync(full).isFile()) {
          const bytes = readFileSync(full);
          const mime = MIME_TYPES[extname(full).toLowerCase()] ?? 'application/octet-stream';
          const rawRes = new Response(new Uint8Array(bytes), {
            status: 200,
            headers: {
              'content-type': mime,
              'cache-control': staticCacheControl,
              ...baseHeaders,
            },
          });
          return finish({ status: 200, headers: baseHeaders, body: null, rawResponse: rawRes });
        }
      }

      // Built-in Spring Actuator & Swagger UI endpoints
      if (method === 'GET') {
        if (pathname === '/health') {
          return finish(
            makeJsonResult(
              {
                status: 'UP',
                framework: 'aether',
                uptimeMs: Date.now() - startedAt,
                runtime: runtimeName,
              },
              200,
              baseHeaders,
            ),
          );
        }
        if (pathname === '/actuator/graph') {
          return finish(makeJsonResult(container.getGraph(), 200, baseHeaders));
        }
        if (pathname === '/openapi.json') {
          const headers: Record<string, string> = {
            'content-type': 'application/json; charset=utf-8',
            ...baseHeaders,
          };
          const rid = AetherContext.requestId();
          if (rid) headers['x-request-id'] = rid;
          return finish({ status: 200, headers, body: cachedOpenApiJson });
        }
        if (pathname === '/docs' && options.swaggerUi !== false) {
          return finish({
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8', ...baseHeaders },
            body: cachedSwaggerHtml,
          });
        }
      }

      // 1. O(1) static route match
      let route = staticRoutes.get(`${method} ${pathname}`);
      let params: Record<string, string> = EMPTY_PARAMS;

      // 2. Dynamic :param route match
      if (!route) {
        const matched = matchDynamic(method, pathname);
        if (!matched) {
          return finish(
            makeJsonResult(
              { error: 'NOT_FOUND', message: `No route matched ${method} ${pathname}` },
              404,
              baseHeaders,
            ),
          );
        }
        route = matched.route;
        params = matched.params;
      }

      matchedController = route.controller;
      matchedAction = route.action;

      const query = queryStr ? parseQueryString(queryStr) : EMPTY_QUERY;
      const executionContext: ExecutionContext = {
        controller: route.controller,
        action: route.action,
        method,
        path: pathname,
        headers: input.headers,
        params,
        query,
        metadata: route.metadata ?? EMPTY_QUERY,
        readRawBody: input.readRawBody,
        state: new Map<string, unknown>(),
      };

      try {
        // 1. Run Global + Route Guards
        const guards = [...(options.globalGuards ?? []), ...(route.guards ?? [])];
        for (let g = 0; g < guards.length; g++) {
          const allowed = await guards[g]!.canActivate(executionContext);
          if (!allowed) {
            throw new ForbiddenError('Access denied by guard');
          }
        }

        // 2. Build Interceptor Chain wrapping the route handler
        const interceptors: AetherInterceptor[] = [
          ...(options.globalInterceptors ?? []),
          ...(route.interceptors ?? []),
        ];

        const invokeHandler = () =>
          route!.handler({
            get request() {
              return input.getRawRequest();
            },
            executionContext,
            params,
            query,
            headers: input.headers,
            readBody: input.readBody,
            readRawBody: input.readRawBody,
          });

        let pipeline: () => Promise<unknown> = invokeHandler;
        for (let i = interceptors.length - 1; i >= 0; i--) {
          const interceptor = interceptors[i]!;
          const next = pipeline;
          pipeline = () => interceptor.intercept(executionContext, next);
        }

        const result = await pipeline();

        if (result instanceof Response) {
          return finish({ status: result.status, headers: baseHeaders, body: null, rawResponse: result });
        }
        if (result === undefined) {
          return finish({ status: route.statusCode ?? 204, headers: baseHeaders, body: null });
        }
        const status = route.statusCode ?? (method === 'POST' ? 201 : 200);
        return finish(makeJsonResult(result, status, baseHeaders));
      } catch (err) {
        if (options.exceptionFilter) {
          const custom = options.exceptionFilter(err, executionContext);
          if (custom) {
            return finish(
              makeJsonResult(custom.body, custom.status, {
                ...baseHeaders,
                ...custom.headers,
              }),
            );
          }
        }
        if (err instanceof RateLimitError) {
          return finish(
            makeJsonResult(
              {
                error: err.code,
                message: err.message,
                retryAfterMs: err.retryAfterMs,
              },
              err.status,
              { ...baseHeaders, 'retry-after': String(Math.ceil(err.retryAfterMs / 1000)) },
            ),
          );
        }
        if (err instanceof HttpError) {
          return finish(
            makeJsonResult(
              {
                error: err.code,
                message: err.message,
                ...(err.details !== undefined ? { details: err.details } : {}),
              },
              err.status,
              baseHeaders,
            ),
          );
        }
        const message = err instanceof Error ? err.message : 'Internal server error';
        return finish(makeJsonResult({ error: 'INTERNAL_SERVER_ERROR', message }, 500, baseHeaders));
      }
    });
  };

  const fetchHandler = async (request: Request): Promise<Response> => {
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    let rawBuf: Buffer | undefined;
    const readRawBody = async (): Promise<Buffer> => {
      if (rawBuf !== undefined) return rawBuf;
      const ab = await request.arrayBuffer();
      rawBuf = Buffer.from(ab);
      return rawBuf;
    };

    let cachedBody: { parsed: boolean; value: unknown } = { parsed: false, value: undefined };
    const readBody = async (): Promise<unknown> => {
      if (cachedBody.parsed) return cachedBody.value;
      const buf = await readRawBody();
      const text = buf.toString('utf8');
      if (!text) {
        cachedBody = { parsed: true, value: undefined };
        return undefined;
      }
      const contentType = headers['content-type'] ?? '';
      if (contentType.includes('application/x-www-form-urlencoded')) {
        cachedBody = { parsed: true, value: parseQueryString(text) };
        return cachedBody.value;
      }
      if (
        contentType.includes('application/json') ||
        text.trimStart().startsWith('{') ||
        text.trimStart().startsWith('[')
      ) {
        try {
          cachedBody = { parsed: true, value: JSON.parse(text) };
          return cachedBody.value;
        } catch {
          throw new BadRequestError('Malformed JSON request body');
        }
      }
      cachedBody = { parsed: true, value: text };
      return cachedBody.value;
    };

    const res = await dispatch({
      method: request.method,
      rawUrl: request.url,
      headers,
      readBody,
      readRawBody,
      getRawRequest: () => request,
    });

    if (res.rawResponse) return res.rawResponse;
    return new Response(res.body, { status: res.status, headers: res.headers });
  };

  return {
    container,
    routes: normalizedRoutes,
    openApiSpec,
    options,
    dispatch,
    fetch: fetchHandler,
    init: () => container.init(),
    destroy: () => container.destroy(),
  };
}
