import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { IntegrationsModule } from '../integrations/integrations.module';
import { AdminPaymentsController, PaymentsController } from './payments.controller';
import { PaymentsService, PAYMENTS_QUEUE } from './payments.service';
import { PaymentsProcessor } from './payments.processor';
import { SaspayModule } from './saspay.module';
import { PayoutsModule } from '../payouts/payouts.module';
import { EmailModule } from '../email/email.module';
import { FileStorageModule } from '../file-storage/file-storage.module';
import { WalletModule } from '../wallet/wallet.module';

@Module({
  imports: [BullModule.registerQueue({ name: PAYMENTS_QUEUE }), EmailModule, FileStorageModule, WalletModule, IntegrationsModule, SaspayModule, PayoutsModule],
  controllers: [PaymentsController, AdminPaymentsController],
  providers: [PaymentsService, PaymentsProcessor],
  exports: [PaymentsService],
})
export class PaymentsModule {}
