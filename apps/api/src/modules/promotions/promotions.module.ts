import { Module } from '@nestjs/common';
import { FileStorageModule } from '../file-storage/file-storage.module';
import { AdminPromotionsController, PromotionsController, SellerPromotionsController } from './promotions.controller';
import { PromotionsService } from './promotions.service';

@Module({
  imports: [FileStorageModule],
  controllers: [PromotionsController, SellerPromotionsController, AdminPromotionsController],
  providers: [PromotionsService],
})
export class PromotionsModule {}
