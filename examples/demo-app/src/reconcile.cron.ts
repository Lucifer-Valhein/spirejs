import { Cron, Service } from '@spire-ts/core';

@Service()
export class InventoryReconcileCron {
  public runs = 0;

  @Cron('*/5 * * * *')
  async reconcile(): Promise<void> {
    this.runs++;
  }
}
