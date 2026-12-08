import type { AetherApp } from '@aether/http';

export interface TestRequestOptions {
  headers?: Record<string, string>;
  body?: unknown;
}

export interface TestResponse<T = unknown> {
  status: number;
  headers: Headers;
  text(): Promise<string>;
  json(): Promise<T>;
}

/**
 * In-process HTTP test client (like Supertest, but with ZERO TCP sockets).
 * Exercises the entire Aether router, Guards, Interceptors, AOT Validators, AOP, and Filters directly.
 */
export class AetherTestClient {
  private initialized = false;

  constructor(private readonly app: AetherApp) {}

  async init(): Promise<void> {
    if (!this.initialized) {
      await this.app.init();
      this.initialized = true;
    }
  }

  async close(): Promise<void> {
    if (this.initialized) {
      await this.app.destroy();
      this.initialized = false;
    }
  }

  async request<T = unknown>(
    method: string,
    path: string,
    options: TestRequestOptions = {},
  ): Promise<TestResponse<T>> {
    await this.init();
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    let bodyInit: string | undefined;
    if (options.body !== undefined) {
      if (typeof options.body === 'string') {
        bodyInit = options.body;
      } else {
        headers['content-type'] ??= 'application/json';
        bodyInit = JSON.stringify(options.body);
      }
    }

    const req = new Request(`http://aether.test${path.startsWith('/') ? path : '/' + path}`, {
      method,
      headers,
      ...(bodyInit !== undefined ? { body: bodyInit } : {}),
    });

    const res = await this.app.fetch(req);
    return {
      status: res.status,
      headers: res.headers,
      text: () => res.text(),
      json: () => res.json() as Promise<T>,
    };
  }

  get<T = unknown>(path: string, options?: TestRequestOptions) {
    return this.request<T>('GET', path, options);
  }
  post<T = unknown>(path: string, options?: TestRequestOptions) {
    return this.request<T>('POST', path, options);
  }
  put<T = unknown>(path: string, options?: TestRequestOptions) {
    return this.request<T>('PUT', path, options);
  }
  patch<T = unknown>(path: string, options?: TestRequestOptions) {
    return this.request<T>('PATCH', path, options);
  }
  delete<T = unknown>(path: string, options?: TestRequestOptions) {
    return this.request<T>('DELETE', path, options);
  }
}

export function createTestClient(app: AetherApp): AetherTestClient {
  return new AetherTestClient(app);
}
