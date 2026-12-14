import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SellerAuthGuard } from '../sellers/guards/seller-auth.guard';
import { UpdatePayoutSettingsDto } from './dto/payout-settings.dto';
import { PayoutsService } from './payouts.service';

@ApiTags('Envois d’argent — administration')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(JwtAuthGuard)
export class AdminPayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get('payouts/status')
  @ApiOperation({ summary: 'Envoi automatique des retraits : réglages, pause, solde SasPay, derniers envois' })
  status() {
    return this.payouts.adminStatus();
  }

  @Put('payouts/settings')
  @ApiOperation({ summary: 'Activer ou arrêter l’envoi automatique, et régler ses plafonds (lève une pause)' })
  updateSettings(@Body() dto: UpdatePayoutSettingsDto) {
    return this.payouts.updateSettings(dto);
  }

  @Post('payouts/:id/check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revérifier un envoi auprès de SasPay' })
  recheck(@Param('id', ParseUUIDPipe) id: string) {
    return this.payouts.recheck(id);
  }

  @Post('payouts/:id/abandon')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Abandonner une demande restée sans réponse de SasPay (après vérification dans son tableau de bord)' })
  abandon(@Param('id', ParseUUIDPipe) id: string) {
    return this.payouts.abandon(id);
  }

  @Post('wallet/withdrawals/:id/saspay')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Envoyer tout de suite un retrait par SasPay (décision de l’admin)' })
  async sendWithdrawal(@Param('id', ParseUUIDPipe) id: string) {
    await this.payouts.sendWithdrawal(id, 'admin');
    return { ok: true };
  }

  @Post('disputes/:id/saspay-refund')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Renvoyer au client, par SasPay, un remboursement accordé' })
  async refundDispute(@Param('id', ParseUUIDPipe) id: string) {
    await this.payouts.refundDispute(id);
    return { ok: true };
  }
}

@ApiTags('Vendeurs — portefeuille')
@ApiBearerAuth()
@Controller('seller/wallet')
@UseGuards(SellerAuthGuard)
export class SellerPayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get('payout-info')
  @ApiOperation({ summary: 'Envoi automatique actif ou non, et frais d’envoi SasPay par opérateur' })
  info() {
    return this.payouts.sellerInfo();
  }
}
