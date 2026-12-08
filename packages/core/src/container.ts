export interface LifecycleAware {
  onInit?(): void | Promise<void>;
  onDestroy?(): void | Promise<void>;
}

export interface ExecutionContext {
  readonly controller: string;
  readonly action: string;
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly params: Record<string, string>;
  readonly query: Record<string, string>;
  /** Static compile-time route metadata from @Meta({ ... }) decorators (zero Reflector). */
  readonly metadata: Readonly<Record<string, unknown>>;
  /** Lazy raw request body Buffer accessor (e.g. for webhook HMAC verification inside Guards). */
  readonly readRawBody: () => Promise<Buffer>;
  /** Mutable request-scoped state bag (e.g. attach authenticated user from an AuthGuard). */
  readonly state: Map<string, unknown>;
}

export interface CanActivate {
  canActivate(context: ExecutionContext): boolean | Promise<boolean>;
}

export interface SpireInterceptor {
  intercept<T = unknown>(context: ExecutionContext, next: () => Promise<T>): Promise<T>;
}

export interface GraphNode {
  id: string;
  kind:
    | 'service'
    | 'repository'
    | 'controller'
    | 'native'
    | 'guard'
    | 'interceptor'
    | 'gateway'
    | 'processor';
  provides: string[];
  dependsOn: string[];
  file: string;
  aop?: { method: string; aspects: string[] }[];
}

export interface GraphSnapshot {
  framework: 'spirejs';
  version: string;
  nodes: GraphNode[];
}

/**
 * Lightweight AOT container shell populated by compiler-generated `app.gen.ts`.
 * No runtime scanning or reflection occurs here.
 */
export class SpireContainer {
  private readonly instances = new Map<string, unknown>();
  private readonly ordered: unknown[] = [];
  private graph: GraphSnapshot = { framework: 'spirejs', version: '0.3.0', nodes: [] };

  register<T>(tokens: string[], instance: T): T {
    for (const token of tokens) {
      this.instances.set(token, instance);
    }
    this.ordered.push(instance);
    return instance;
  }

  get<T>(token: string): T {
    if (!this.instances.has(token)) {
      throw new Error(`[SpireJS] Token "${token}" is not registered in the AOT container.`);
    }
    return this.instances.get(token) as T;
  }

  has(token: string): boolean {
    return this.instances.has(token);
  }

  setGraph(graph: GraphSnapshot): void {
    this.graph = graph;
  }

  getGraph(): GraphSnapshot {
    return this.graph;
  }

  async init(): Promise<void> {
    for (const inst of this.ordered) {
      const aware = inst as LifecycleAware;
      if (typeof aware?.onInit === 'function') {
        await aware.onInit();
      }
    }
  }

  async destroy(): Promise<void> {
    for (let i = this.ordered.length - 1; i >= 0; i--) {
      const aware = this.ordered[i] as LifecycleAware;
      if (typeof aware?.onDestroy === 'function') {
        await aware.onDestroy();
      }
    }
  }
}
