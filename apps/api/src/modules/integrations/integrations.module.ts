import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { EmailModule } from '../email/email.module';
import { SellersModule } from '../sellers/sellers.module';
import { AdminIntegrationsController, ApiKeyGuard, PublicApiController, SellerIntegrationsController } from './integrations.controller';
import { IntegrationsProcessor } from './integrations.processor';
import { IntegrationsService, INTEGRATIONS_QUEUE } from './integrations.service';

@Module({
  imports: [BullModule.registerQueue({ name: INTEGRATIONS_QUEUE }), EmailModule, SellersModule],
  controllers: [SellerIntegrationsController, AdminIntegrationsController, PublicApiController],
  providers: [IntegrationsService, IntegrationsProcessor, ApiKeyGuard],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
