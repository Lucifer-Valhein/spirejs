/**
 * Dual-compatible compile-time marker decorators used by @spire-ts/compiler-go.
 *
 * Works seamlessly under BOTH:
 * - Modern TC39 Stage 3 decorators (`experimentalDecorators: false`, default in TS 5/7)
 * - Legacy experimental decorators (`experimentalDecorators: true`, e.g. when coexisting with sequelize-typescript)
 *
 * ZERO reflect-metadata required by SpireJS itself.
 */

export interface ServiceOptions {
  /** Optional explicit token name; defaults to class name and implemented interfaces. */
  token?: string;
}

export interface RateLimitOptions {
  /** Maximum requests allowed per window. */
  max: number;
  /** Time window in milliseconds. */
  windowMs: number;
  /** Optional static key prefix (default: "ClassName.methodName"). */
  key?: string;
}

export interface CacheableOptions {
  /** Cache entry TTL in milliseconds (default: 60000). */
  ttlMs?: number;
  /** Optional static key prefix (default: "ClassName.methodName"). */
  key?: string;
}

export interface NativeServiceOptions {
  /** Path to compiled WASM binary relative to project root. */
  wasm: string;
}

export interface GatewayOptions {
  namespace?: string;
  path?: string;
}

type AnyConstructor = abstract new (...args: any[]) => any;

// Dual signature compatible with both TC39 Stage 3 and legacy experimentalDecorators
function noopClassDecorator(_target: any, _context?: any): any {}
function noopMethodDecorator(_target: any, _keyOrContext?: any, _descriptor?: any): any {}
function noopClassOrMethodDecorator(_target: any, _keyOrContext?: any, _descriptor?: any): any {}

export function Service(_options?: ServiceOptions) {
  return noopClassDecorator;
}

export function Repository(_options?: ServiceOptions) {
  return noopClassDecorator;
}

export function Controller(_prefix = '') {
  return noopClassDecorator;
}

export function Guard() {
  return noopClassDecorator;
}

export function Interceptor() {
  return noopClassDecorator;
}

export function NativeService(_options: NativeServiceOptions) {
  return noopClassDecorator;
}

export function WebSocketGateway(_options?: GatewayOptions) {
  return noopClassDecorator;
}

export function Processor(_queueName: string) {
  return noopClassDecorator;
}

export function Get(_path = '') {
  return noopMethodDecorator;
}

export function Post(_path = '') {
  return noopMethodDecorator;
}

export function Put(_path = '') {
  return noopMethodDecorator;
}

export function Patch(_path = '') {
  return noopMethodDecorator;
}

export function Delete(_path = '') {
  return noopMethodDecorator;
}

export function HttpCode(_status: number) {
  return noopMethodDecorator;
}

export function Meta(_metadata: Record<string, unknown>) {
  return noopClassOrMethodDecorator;
}

export function Transactional() {
  return noopMethodDecorator;
}

export function RateLimit(_options: RateLimitOptions) {
  return noopMethodDecorator;
}

export function Cacheable(_options?: CacheableOptions) {
  return noopMethodDecorator;
}

export function UseGuards(..._guards: AnyConstructor[]) {
  return noopClassOrMethodDecorator;
}

export function UseInterceptors(..._interceptors: AnyConstructor[]) {
  return noopClassOrMethodDecorator;
}

export function SubscribeMessage(_event: string) {
  return noopMethodDecorator;
}

export function Job(_jobName = '*') {
  return noopMethodDecorator;
}

export function Cron(_expression: string) {
  return noopMethodDecorator;
}
