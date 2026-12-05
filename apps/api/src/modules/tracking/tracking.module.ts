import { Module } from '@nestjs/common';
import { AdminTrackingController, TrackingController } from './tracking.controller';
import { TrackingService } from './tracking.service';

@Module({
  controllers: [TrackingController, AdminTrackingController],
  providers: [TrackingService],
})
export class TrackingModule {}
