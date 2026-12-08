import { Job, Processor } from '@spire-ts/core';
import type { QueueJob } from '@spire-ts/queues';

@Processor('shopify-sync')
export class ShopifySyncProcessor {
  public readonly processed: { orderId: number; storeId: number }[] = [];

  @Job('order-created')
  async onOrderCreated(job: QueueJob<{ orderId: number; storeId: number }>): Promise<void> {
    this.processed.push(job.data);
  }
}
