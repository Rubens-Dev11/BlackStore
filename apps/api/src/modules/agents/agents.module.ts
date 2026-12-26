import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { FileStorageModule } from '../file-storage/file-storage.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ProductsModule } from '../products/products.module';
import { SellerProductsModule } from '../seller-products/seller-products.module';
import { SellersModule } from '../sellers/sellers.module';
import { AgentKeyGuard, AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';

@Module({
  imports: [EmailModule, FileStorageModule, IntegrationsModule, ProductsModule, SellerProductsModule, SellersModule],
  controllers: [AgentsController],
  providers: [AgentsService, AgentKeyGuard],
})
export class AgentsModule {}
