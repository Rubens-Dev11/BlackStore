import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PaymentsService, PAYMENTS_QUEUE } from './payments.service';

// Un tour à la fois : deux tours ne vérifient jamais la même session en même temps.
@Processor(PAYMENTS_QUEUE, { concurrency: 1 })
export class PaymentsProcessor extends WorkerHost {
  private readonly logger = new Logger(PaymentsProcessor.name);

  constructor(private readonly paymentsService: PaymentsService) {
    super();
  }

  async process(): Promise<void> {
    await this.paymentsService.runDue();
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.warn(`Tour de suivi des paiements ${job?.id ?? ''} interrompu : ${error.message}`);
  }
}
