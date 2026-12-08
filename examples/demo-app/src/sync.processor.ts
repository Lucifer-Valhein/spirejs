import { Job, Processor } from '@spirejs/core';
import type { QueueJob } from '@spirejs/queues';

@Processor('shopify-sync')
export class ShopifySyncProcessor {
  public readonly processed: { orderId: number; storeId: number }[] = [];

  @Job('order-created')
  async onOrderCreated(job: QueueJob<{ orderId: number; storeId: number }>): Promise<void> {
    this.processed.push(job.data);
  }
}
