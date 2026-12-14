import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PAYOUTS_QUEUE } from './payout-rules';
import { PayoutsService } from './payouts.service';

// Un traitement à la fois : deux envois ne partent jamais en même temps pour le même retrait.
@Processor(PAYOUTS_QUEUE, { concurrency: 1 })
export class PayoutsProcessor extends WorkerHost {
  private readonly logger = new Logger(PayoutsProcessor.name);

  constructor(private readonly payouts: PayoutsService) {
    super();
  }

  async process(job: Job<{ withdrawalId?: string }>): Promise<void> {
    if (job.name === 'envoi' && job.data.withdrawalId) await this.payouts.sendWithdrawal(job.data.withdrawalId, 'auto');
    else await this.payouts.runDue();
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.warn(`Traitement des envois ${job?.name ?? ''} ${job?.id ?? ''} interrompu : ${error.message}`);
  }
}
