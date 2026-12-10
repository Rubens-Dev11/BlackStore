import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Post, RawBodyRequest, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PaymentsService } from './payments.service';

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('initiate')
  @ApiOperation({ summary: 'Ouvrir la page de paiement SasPay de la commande' })
  @ApiResponse({ status: 201, description: 'Adresse de la page de paiement (paymentUrl)' })
  @ApiResponse({ status: 404, description: 'Commande introuvable' })
  @ApiResponse({ status: 409, description: 'Commande déjà payée, gratuite ou non en attente' })
  @ApiResponse({ status: 503, description: 'Paiement en ligne indisponible' })
  async initiatePayment(@Body('orderId') orderId: unknown) {
    return this.paymentsService.initiatePayment(orderId);
  }

  @Post('saspay/webhook')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Notification SasPay (signature HMAC vérifiée sur le corps brut)' })
  @ApiResponse({ status: 200, description: 'Notification reçue' })
  @ApiResponse({ status: 401, description: 'Signature invalide ou notification trop ancienne' })
  async saspayWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-webhook-signature') signature?: string,
    @Headers('x-webhook-timestamp') timestamp?: string,
    @Headers('x-webhook-event') event?: string,
  ) {
    await this.paymentsService.handleWebhook(req.rawBody, { signature, timestamp, event });
    return { received: true };
  }
}

@ApiTags('Payments')
@Controller('admin/payments')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class AdminPaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get('status')
  @ApiOperation({ summary: 'État du paiement en ligne SasPay (clé, mode, notifications, paiements en double)' })
  status() {
    return this.paymentsService.adminStatus();
  }
}
