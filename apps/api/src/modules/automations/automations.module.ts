import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { EmailModule } from '../email/email.module';
import { AdminAutomationsController, SellerAutomationsController } from './automations.controller';
import { AutomationsProcessor } from './automations.processor';
import { AutomationsService, AUTOMATIONS_QUEUE } from './automations.service';

@Module({
  imports: [BullModule.registerQueue({ name: AUTOMATIONS_QUEUE }), EmailModule],
  controllers: [SellerAutomationsController, AdminAutomationsController],
  providers: [AutomationsService, AutomationsProcessor],
})
export class AutomationsModule {}
