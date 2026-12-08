import type {
  AetherContainer,
  AetherInterceptor,
  CanActivate,
  ExecutionContext,
} from '@aether/core';

/**
 * Compile-time parameter binding types recognized by @aether/compiler-go.
 * Zero runtime overhead — erased completely to plain types.
 */
export type Body<T> = T;
export type Params<T> = T;
export type Query<T> = T;
export type Headers<T> = T;
export type RawBody = Buffer;
export type Context = ExecutionContext;
export type CurrentUser<T = unknown> = T;

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RouteContext {
  request: Request;
  executionContext: ExecutionContext;
  params: Record<string, string>;
  query: Record<string, string>;
  headers: Record<string, string>;
  readBody: () => Promise<unknown>;
  readRawBody: () => Promise<Buffer>;
}

export interface RouteDefinition {
  method: HttpMethod;
  path: string;
  controller: string;
  action: string;
  statusCode?: number;
  metadata?: Readonly<Record<string, unknown>>;
  guards?: CanActivate[];
  interceptors?: AetherInterceptor[];
  handler: (ctx: RouteContext) => Promise<unknown>;
}

export interface CorsOptions {
  origin?: boolean | string | string[] | ((origin: string) => boolean);
  methods?: string[];
  allowedHeaders?: string[];
  exposedHeaders?: string[];
  credentials?: boolean;
  maxAge?: number;
}

export interface GlobalPrefixOptions {
  prefix: string;
  exclude?: string[];
}

export type ExceptionFilter = (
  error: unknown,
  context: ExecutionContext,
) => { status: number; body: unknown; headers?: Record<string, string> } | undefined;

export interface SecurityHeadersOptions {
  frameOptions?: 'DENY' | 'SAMEORIGIN' | false;
  contentTypeNoSniff?: boolean;
  referrerPolicy?: string | false;
  hsts?: boolean | string;
}

export interface RequestMetric {
  method: string;
  path: string;
  status: number;
  durationMs: number;
  requestId?: string;
  tenantId?: string;
  controller?: string;
  action?: string;
}

export interface StaticFilesOptions {
  /** Local directory to serve static files from. */
  rootDir: string;
  /** URL prefix (default: '/static'). */
  prefix?: string;
  /** Cache-Control header value (default: 'public, max-age=3600'). */
  cacheControl?: string;
}

export interface AetherAppOptions {
  globalPrefix?: GlobalPrefixOptions;
  cors?: boolean | CorsOptions;
  /** Built-in Helmet-style security headers (default: true). */
  securityHeaders?: boolean | SecurityHeadersOptions;
  /** Serve static assets safely from a local directory. */
  staticFiles?: StaticFilesOptions;
  /** Pluggable telemetry/metrics hook for OpenTelemetry, Prometheus, Datadog, or Sentry. */
  onRequestComplete?: (metric: RequestMetric) => void;
  globalGuards?: CanActivate[];
  globalInterceptors?: AetherInterceptor[];
  exceptionFilter?: ExceptionFilter;
  /** Maximum request body size in bytes (default: 50MB). */
  maxBodyBytes?: number;
  /** Serve interactive Swagger UI at /docs (default: true). */
  swaggerUi?: boolean;
}

export interface DispatchInput {
  method: string;
  rawUrl: string;
  headers: Record<string, string>;
  readBody: () => Promise<unknown>;
  readRawBody: () => Promise<Buffer>;
  getRawRequest: () => Request;
}

export interface DispatchResult {
  status: number;
  headers: Record<string, string>;
  body: string | null;
  rawResponse?: Response;
}

export interface AetherApp {
  readonly container: AetherContainer;
  readonly routes: RouteDefinition[];
  readonly openApiSpec: Record<string, unknown>;
  readonly options: AetherAppOptions;
  /** Zero-allocation fast-path dispatcher used by Node.js adapter. */
  dispatch(input: DispatchInput): Promise<DispatchResult>;
  /** WinterTC Web Standard fetch handler — runs on Bun.serve(), Node.js, Deno, and Edge. */
  fetch(request: Request): Promise<Response>;
  init(): Promise<void>;
  destroy(): Promise<void>;
}

export interface ServerHandle {
  readonly runtime: 'node' | 'bun';
  readonly url: string;
  readonly port: number;
  /** Underlying Node http.Server or Bun server instance (e.g. for attaching Socket.io). */
  readonly rawServer?: unknown;
  close(): Promise<void>;
}
