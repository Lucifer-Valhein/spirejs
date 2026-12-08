export * from './cron.js';
export * from './bullmq.js';

export interface QueueJob<T = unknown> {
  readonly id: string;
  readonly queue: string;
  readonly name: string;
  readonly data: T;
  readonly attempt: number;
}

export interface EnqueueOptions {
  attempts?: number;
  delayMs?: number;
}

export type JobHandler<T = unknown> = (job: QueueJob<T>) => Promise<void> | void;

export interface QueueDriver {
  registerProcessor(queue: string, jobName: string, handler: JobHandler): void;
  enqueue<T>(queue: string, jobName: string, data: T, options?: EnqueueOptions): Promise<string>;
}

/**
 * Zero-dependency in-memory queue driver with automatic retry support.
 * Swap with a BullMQ / Redis driver in production without changing any @Processor() code.
 */
export class InMemoryQueueDriver implements QueueDriver {
  private readonly handlers = new Map<string, JobHandler>();
  private seq = 0;

  registerProcessor(queue: string, jobName: string, handler: JobHandler): void {
    this.handlers.set(`${queue}:${jobName}`, handler);
  }

  async enqueue<T>(
    queue: string,
    jobName: string,
    data: T,
    options: EnqueueOptions = {},
  ): Promise<string> {
    const id = `${queue}-${++this.seq}`;
    const maxAttempts = Math.max(1, options.attempts ?? 1);
    const handler =
      this.handlers.get(`${queue}:${jobName}`) ?? this.handlers.get(`${queue}:*`);

    if (!handler) {
      throw new Error(`[SpireJS Queues] No processor registered for "${queue}:${jobName}"`);
    }

    const execute = async () => {
      let lastErr: unknown;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          await handler({ id, queue, name: jobName, data, attempt });
          return;
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr;
    };

    if (options.delayMs && options.delayMs > 0) {
      setTimeout(() => {
        void execute();
      }, options.delayMs);
    } else {
      await execute();
    }
    return id;
  }
}
