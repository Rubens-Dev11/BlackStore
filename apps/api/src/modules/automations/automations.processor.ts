import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { AutomationsService, AUTOMATIONS_QUEUE } from './automations.service';

// Un tour à la fois : deux tours ne se croisent jamais (et chaque commande n'est réservée qu'une fois).
@Processor(AUTOMATIONS_QUEUE, { concurrency: 1 })
export class AutomationsProcessor extends WorkerHost {
  private readonly logger = new Logger(AutomationsProcessor.name);

  constructor(private readonly automationsService: AutomationsService) {
    super();
  }

  async process(): Promise<void> {
    await this.automationsService.runDue();
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.warn(`Tour des e-mails automatiques ${job?.id ?? ''} interrompu : ${error.message}`);
  }
}
