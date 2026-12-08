import { Interceptor, type SpireInterceptor, type ExecutionContext } from '@spire-ts/core';

@Interceptor()
export class AuditInterceptor implements SpireInterceptor {
  public readonly traces: string[] = [];

  async intercept<T>(context: ExecutionContext, next: () => Promise<T>): Promise<T> {
    const start = performance.now();
    const res = await next();
    const ms = (performance.now() - start).toFixed(2);
    this.traces.push(`${context.method} ${context.path} -> ${ms}ms`);
    return res;
  }
}
