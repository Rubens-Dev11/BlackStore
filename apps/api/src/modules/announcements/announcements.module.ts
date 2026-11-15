import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { EmailModule } from '../email/email.module';
import { AdminAnnouncementsController, AnnouncementsController } from './announcements.controller';
import { AnnouncementsProcessor } from './announcements.processor';
import { AnnouncementsService, ANNOUNCEMENTS_QUEUE } from './announcements.service';

@Module({
  imports: [BullModule.registerQueue({ name: ANNOUNCEMENTS_QUEUE }), EmailModule],
  controllers: [AnnouncementsController, AdminAnnouncementsController],
  providers: [AnnouncementsService, AnnouncementsProcessor],
})
export class AnnouncementsModule {}
