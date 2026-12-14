import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { EmailModule } from '../email/email.module';
import { SaspayModule } from '../payments/saspay.module';
import { SellersModule } from '../sellers/sellers.module';
import { PAYOUTS_QUEUE } from './payout-rules';
import { AdminPayoutsController, SellerPayoutsController } from './payouts.controller';
import { PayoutsProcessor } from './payouts.processor';
import { PayoutsService } from './payouts.service';

/** Envois d'argent par SasPay (retraits des vendeurs, remboursements des clients). */
@Module({
  imports: [BullModule.registerQueue({ name: PAYOUTS_QUEUE }), EmailModule, SaspayModule, SellersModule],
  controllers: [AdminPayoutsController, SellerPayoutsController],
  providers: [PayoutsService, PayoutsProcessor],
  exports: [PayoutsService],
})
export class PayoutsModule {}
