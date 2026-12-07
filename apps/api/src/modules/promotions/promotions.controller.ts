import { Body, ConflictException, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { IpThrottlerGuard } from '../auth/guards/ip-throttler.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SellerAuthGuard } from '../sellers/guards/seller-auth.guard';
import { SellerRequestUser } from '../sellers/strategies/seller-jwt.strategy';
import { CreatePromotionDto, ModeratePromotionDto, PromotionEventDto, PromotionQueryDto, UpdatePromotionDto } from './dto/promotion.dto';
import { PromotionsService } from './promotions.service';

const sellerId = (req: Request) => (req.user as SellerRequestUser).sellerId;
const NO_STORE = 'Créez d’abord votre boutique : les bannières et popups s’affichent sur ses pages.';

@ApiTags('Popups et bannières')
@Controller('promotions')
export class PromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Get()
  // Lecture simple, appelée à chaque page (souvent par le serveur de la boutique) : gardée 1 min en cache.
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({ summary: 'Bannière et popup à afficher sur une fiche produit, une boutique ou l’accueil' })
  forPage(@Query() query: PromotionQueryDto) {
    return this.promotions.forPage(query);
  }

  @Post(':id/evenement')
  @HttpCode(204)
  @UseGuards(IpThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Compter l’ouverture d’une popup ou un clic sur le bouton (compteur indicatif)' })
  async event(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PromotionEventDto) {
    await this.promotions.record(id, dto.type);
  }
}

@ApiTags('Vendeurs — popups et bannières')
@ApiBearerAuth()
@Controller('seller/promotions')
@UseGuards(SellerAuthGuard)
export class SellerPromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  private async store(req: Request) {
    const store = await this.promotions.storeOfSeller(sellerId(req));
    if (!store) {
      throw new ConflictException(NO_STORE);
    }
    return store;
  }

  @Get()
  @ApiOperation({ summary: 'Bannières et popups de la boutique du vendeur connecté' })
  async list(@Req() req: Request) {
    const store = await this.promotions.storeOfSeller(sellerId(req));
    if (!store) {
      return { owner: null, hasStore: false, promotions: [], products: [], promoCodes: [] };
    }
    return { owner: store.name, hasStore: true, ...(await this.promotions.list(store.id)) };
  }

  @Post()
  @ApiOperation({ summary: 'Créer une bannière ou une popup pour sa boutique' })
  async create(@Req() req: Request, @Body() dto: CreatePromotionDto) {
    return this.promotions.create((await this.store(req)).id, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Modifier, mettre en pause ou réafficher une bannière ou une popup' })
  async update(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePromotionDto) {
    return this.promotions.update((await this.store(req)).id, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Supprimer une bannière ou une popup' })
  async remove(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.promotions.remove((await this.store(req)).id, id);
  }
}

@ApiTags('Popups et bannières — administration')
@ApiBearerAuth()
@Controller('admin/promotions')
@UseGuards(JwtAuthGuard)
export class AdminPromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Get()
  @ApiOperation({ summary: 'Bannières et popups de BlackStore (accueil et produits vendus par BlackStore)' })
  async list() {
    return { owner: 'BlackStore', hasStore: true, ...(await this.promotions.list(null)) };
  }

  @Get('vendeurs')
  @ApiOperation({ summary: 'Bannières et popups des vendeurs (200 plus récentes), pour les retirer si besoin' })
  listSellers() {
    return this.promotions.listSellers();
  }

  @Patch('vendeurs/:id')
  @ApiOperation({ summary: 'Retirer (ou rétablir) une bannière ou une popup de vendeur' })
  moderate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ModeratePromotionDto) {
    return this.promotions.moderate(id, dto.disabledByAdmin);
  }

  @Post()
  @ApiOperation({ summary: 'Créer une bannière ou une popup de BlackStore' })
  create(@Body() dto: CreatePromotionDto) {
    return this.promotions.create(null, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Modifier, mettre en pause ou réafficher une bannière ou une popup de BlackStore' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePromotionDto) {
    return this.promotions.update(null, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Supprimer une bannière ou une popup de BlackStore' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.promotions.remove(null, id);
  }
}
