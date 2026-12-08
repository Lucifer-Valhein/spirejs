import type { LifecycleAware } from '@spire-ts/core';
import type { EnqueueOptions, JobHandler, QueueDriver } from './index.js';

export interface BullMqQueueLike {
  add(name: string, data: unknown, opts?: Record<string, unknown>): Promise<{ id?: string }>;
  close(): Promise<void>;
}

export interface BullMqWorkerLike {
  close(): Promise<void>;
}

export interface BullMqAdapterOptions {
  connection: unknown;
  Queue: new (name: string, opts: { connection: unknown }) => BullMqQueueLike;
  Worker: new (
    name: string,
    processor: (job: { id?: string; name: string; data: unknown; attemptsMade?: number }) => Promise<void>,
    opts: { connection: unknown; concurrency?: number },
  ) => BullMqWorkerLike;
  concurrency?: number;
}

/**
 * Production BullMQ + Redis QueueDriver adapter.
 * Connects SpireJS's @Processor() / @Job() decorators directly to existing Redis/BullMQ infrastructure.
 */
export class BullMqQueueDriver implements QueueDriver, LifecycleAware {
  private readonly queues = new Map<string, BullMqQueueLike>();
  private readonly workers = new Map<string, BullMqWorkerLike>();
  private readonly handlers = new Map<string, Map<string, JobHandler>>();

  constructor(private readonly opts: BullMqAdapterOptions) {}

  registerProcessor(queue: string, jobName: string, handler: JobHandler): void {
    let byJob = this.handlers.get(queue);
    if (!byJob) {
      byJob = new Map();
      this.handlers.set(queue, byJob);
    }
    byJob.set(jobName, handler);

    if (!this.workers.has(queue)) {
      const worker = new this.opts.Worker(
        queue,
        async (job) => {
          const map = this.handlers.get(queue);
          const fn = map?.get(job.name) ?? map?.get('*');
          if (!fn) {
            throw new Error(`[SpireJS BullMQ] No @Job handler for "${queue}:${job.name}"`);
          }
          await fn({
            id: String(job.id ?? ''),
            queue,
            name: job.name,
            data: job.data,
            attempt: (job.attemptsMade ?? 0) + 1,
          });
        },
        { connection: this.opts.connection, concurrency: this.opts.concurrency ?? 5 },
      );
      this.workers.set(queue, worker);
    }
  }

  private getQueue(name: string): BullMqQueueLike {
    let q = this.queues.get(name);
    if (!q) {
      q = new this.opts.Queue(name, { connection: this.opts.connection });
      this.queues.set(name, q);
    }
    return q;
  }

  async enqueue<T>(
    queue: string,
    jobName: string,
    data: T,
    options: EnqueueOptions = {},
  ): Promise<string> {
    const q = this.getQueue(queue);
    const added = await q.add(jobName, data, {
      ...(options.attempts !== undefined ? { attempts: options.attempts } : {}),
      ...(options.delayMs !== undefined ? { delay: options.delayMs } : {}),
    });
    return String(added.id ?? '');
  }

  async onDestroy(): Promise<void> {
    for (const w of this.workers.values()) await w.close();
    for (const q of this.queues.values()) await q.close();
    this.workers.clear();
    this.queues.clear();
  }
}
