import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { SellersService } from './sellers.service';
import { SellerPinService } from './seller-pin.service';
import { IpThrottlerGuard } from '../auth/guards/ip-throttler.guard';
import { SellerAuthGuard } from './guards/seller-auth.guard';
import { SellerRequestUser } from './strategies/seller-jwt.strategy';
import { ChangeSellerPasswordDto, ChangeSellerPinDto, CreateSellerPinDto, UpdateSellerProfileDto } from './dto/seller-account.dto';

const sellerId = (req: Request) => (req.user as SellerRequestUser).sellerId;

@ApiTags('Vendeurs — compte')
@ApiBearerAuth()
@Controller('seller/me')
@UseGuards(SellerAuthGuard)
export class SellerAccountController {
  constructor(
    private readonly sellersService: SellersService,
    private readonly pins: SellerPinService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Profil du vendeur connecté' })
  getProfile(@Req() req: Request) {
    return this.sellersService.getProfile(sellerId(req));
  }

  @Patch()
  @ApiOperation({ summary: 'Modifier son profil (nom, téléphone)' })
  updateProfile(@Req() req: Request, @Body() dto: UpdateSellerProfileDto) {
    return this.sellersService.updateProfile(sellerId(req), dto);
  }

  @Patch('password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Changer son mot de passe' })
  @ApiResponse({ status: 200, description: 'Mot de passe modifié, toutes les sessions sont fermées' })
  @ApiResponse({ status: 400, description: 'Mot de passe actuel incorrect ou nouveau mot de passe invalide' })
  async changePassword(@Req() req: Request, @Body() dto: ChangeSellerPasswordDto) {
    await this.sellersService.changePassword(sellerId(req), dto);
    return { message: 'Mot de passe modifié' };
  }

  // ── Code PIN (retraits, clés d’API) ───────────────────────────────────

  @Post('pin')
  @UseGuards(IpThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Créer son code PIN (6 chiffres), avec le mot de passe du compte' })
  @ApiResponse({ status: 409, description: 'Un code PIN existe déjà' })
  createPin(@Req() req: Request, @Body() dto: CreateSellerPinDto) {
    return this.pins.create(sellerId(req), dto.password, dto.pin);
  }

  @Patch('pin')
  @ApiOperation({ summary: 'Changer son code PIN (code actuel demandé)' })
  @ApiResponse({ status: 403, description: 'Code PIN bloqué après 5 erreurs (code PIN_LOCKED)' })
  changePin(@Req() req: Request, @Body() dto: ChangeSellerPinDto) {
    return this.pins.change(sellerId(req), dto.currentPin, dto.newPin);
  }

  @Post('pin/oubli')
  @HttpCode(HttpStatus.OK)
  @UseGuards(IpThrottlerGuard)
  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @ApiOperation({ summary: 'Code PIN oublié : lien valable 1 heure envoyé par e-mail' })
  forgotPin(@Req() req: Request) {
    return this.pins.forgot(sellerId(req));
  }
}
