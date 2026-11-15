import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { AnnouncementJob, AnnouncementsService, ANNOUNCEMENTS_QUEUE } from './announcements.service';

// Une annonce à la fois : les e-mails partent les uns après les autres.
@Processor(ANNOUNCEMENTS_QUEUE, { concurrency: 1 })
export class AnnouncementsProcessor extends WorkerHost {
  private readonly logger = new Logger(AnnouncementsProcessor.name);

  constructor(private readonly announcementsService: AnnouncementsService) {
    super();
  }

  async process(job: Job<AnnouncementJob>): Promise<void> {
    await this.announcementsService.send(job.data.announcementId);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<AnnouncementJob> | undefined, error: Error): void {
    if (job) this.logger.warn(`Annonce ${job.data.announcementId} : essai ${job.attemptsMade} échoué (${error.message})`);
  }
}
