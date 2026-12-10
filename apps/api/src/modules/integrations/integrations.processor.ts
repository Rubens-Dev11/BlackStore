import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { IntegrationsService, INTEGRATIONS_QUEUE } from './integrations.service';

// Quelques envois en parallèle : un outil lent ne bloque pas les autres.
@Processor(INTEGRATIONS_QUEUE, { concurrency: 4 })
export class IntegrationsProcessor extends WorkerHost {
  private readonly logger = new Logger(IntegrationsProcessor.name);

  constructor(private readonly integrationsService: IntegrationsService) {
    super();
  }

  async process(job: Job<{ deliveryId: string }>): Promise<void> {
    await this.integrationsService.deliver(job.data.deliveryId, job.attemptsMade, job.opts.attempts ?? 1);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.warn(`Envoi d'intégration ${job?.data?.deliveryId ?? ''} (essai ${job?.attemptsMade ?? '?'}) : ${error.message}`);
  }
}
