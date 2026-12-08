import { AetherContext } from './context.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LoggerOptions {
  json?: boolean;
  minLevel?: LogLevel;
}

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/**
 * Context-aware structured logger replacing NestJS Logger.
 * Automatically enriches every log entry with `requestId` and `tenantId` from AsyncLocalStorage.
 */
export class AetherLogger {
  private readonly scope: string;
  private readonly jsonMode: boolean;
  private readonly minRank: number;

  constructor(scope = 'Aether', options: LoggerOptions = {}) {
    this.scope = scope;
    this.jsonMode = options.json ?? process.env.NODE_ENV === 'production';
    this.minRank = LEVEL_RANK[options.minLevel ?? 'info'];
  }

  child(scope: string): AetherLogger {
    return new AetherLogger(scope, {
      json: this.jsonMode,
      minLevel: (Object.keys(LEVEL_RANK).find((k) => LEVEL_RANK[k as LogLevel] === this.minRank) ??
        'info') as LogLevel,
    });
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    this.emit('debug', message, meta);
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.emit('info', message, meta);
  }

  log(message: string, meta?: Record<string, unknown>): void {
    this.emit('info', message, meta);
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.emit('warn', message, meta);
  }

  error(message: string, errorOrMeta?: unknown): void {
    const meta =
      errorOrMeta instanceof Error
        ? { error: errorOrMeta.message, stack: errorOrMeta.stack }
        : (errorOrMeta as Record<string, unknown> | undefined);
    this.emit('error', message, meta);
  }

  formatEntry(level: LogLevel, message: string, meta?: Record<string, unknown>): Record<string, unknown> {
    const ctx = AetherContext.current();
    return {
      ts: new Date().toISOString(),
      level,
      scope: this.scope,
      ...(ctx?.requestId ? { requestId: ctx.requestId } : {}),
      ...(ctx?.tenantId ? { tenantId: ctx.tenantId } : {}),
      message,
      ...(meta ?? {}),
    };
  }

  private emit(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    if (LEVEL_RANK[level] < this.minRank) return;
    const entry = this.formatEntry(level, message, meta);
    const line = this.jsonMode
      ? JSON.stringify(entry)
      : `[${entry.ts}] ${level.toUpperCase()} [${this.scope}]${entry.requestId ? ` (req:${entry.requestId})` : ''}${entry.tenantId ? ` (tenant:${entry.tenantId})` : ''} ${message}${meta ? ' ' + JSON.stringify(meta) : ''}`;

    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  }
}
