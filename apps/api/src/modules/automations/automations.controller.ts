import { Body, ConflictException, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SellerAuthGuard } from '../sellers/guards/seller-auth.guard';
import { SellerRequestUser } from '../sellers/strategies/seller-jwt.strategy';
import { AutomationsService } from './automations.service';
import { CreateAutomationDto, ModerateAutomationDto, UpdateAutomationDto } from './dto/automation.dto';

const NO_STORE = 'Créez d’abord votre boutique : les e-mails automatiques partent aux clients de ses produits.';

@ApiTags('Vendeurs — e-mails automatiques')
@ApiBearerAuth()
@Controller('seller/automations')
@UseGuards(SellerAuthGuard)
export class SellerAutomationsController {
  constructor(private readonly automations: AutomationsService) {}

  private async store(req: Request) {
    const store = await this.automations.storeOfSeller((req.user as SellerRequestUser).sellerId);
    if (!store) throw new ConflictException(NO_STORE);
    return store;
  }

  @Get()
  @ApiOperation({ summary: 'E-mails automatiques de la boutique du vendeur connecté, avec leurs envois' })
  async list(@Req() req: Request) {
    const store = await this.automations.storeOfSeller((req.user as SellerRequestUser).sellerId);
    if (!store) {
      return { owner: null, hasStore: false, automations: [], products: [], limit: 0, unsubscribed: 0 };
    }
    return { owner: store.name, hasStore: true, ...(await this.automations.list(store.id)) };
  }

  @Post()
  @ApiOperation({ summary: 'Créer un e-mail automatique (après un achat, ou relance d’une commande non payée)' })
  async create(@Req() req: Request, @Body() dto: CreateAutomationDto) {
    return this.automations.create((await this.store(req)).id, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Modifier, mettre en pause ou réactiver un e-mail automatique' })
  async update(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAutomationDto) {
    return this.automations.update((await this.store(req)).id, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Supprimer un e-mail automatique' })
  async remove(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.automations.remove((await this.store(req)).id, id);
  }

  @Post(':id/essai')
  @HttpCode(200)
  @ApiOperation({ summary: 'Recevoir l’e-mail tel que les clients le verront, à l’adresse du compte' })
  @ApiResponse({ status: 429, description: 'Plus de 5 essais en une heure' })
  async test(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    const user = req.user as SellerRequestUser;
    return this.automations.sendTest((await this.store(req)).id, id, user.email, `vendeur:${user.sellerId}`);
  }
}

@ApiTags('E-mails automatiques — administration')
@ApiBearerAuth()
@Controller('admin/automations')
@UseGuards(JwtAuthGuard)
export class AdminAutomationsController {
  constructor(private readonly automations: AutomationsService) {}

  @Get()
  @ApiOperation({ summary: 'E-mails automatiques de BlackStore (clients des produits vendus par BlackStore)' })
  async list() {
    return { owner: 'BlackStore', hasStore: true, ...(await this.automations.list(null)) };
  }

  @Get('vendeurs')
  @ApiOperation({ summary: 'E-mails automatiques des vendeurs (200 plus récents), pour les retirer si besoin' })
  listSellers() {
    return this.automations.listSellers();
  }

  @Patch('vendeurs/:id')
  @ApiOperation({ summary: 'Retirer (ou rétablir) un e-mail automatique de vendeur' })
  moderate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ModerateAutomationDto) {
    return this.automations.moderate(id, dto.disabledByAdmin);
  }

  @Post()
  @ApiOperation({ summary: 'Créer un e-mail automatique de BlackStore' })
  create(@Body() dto: CreateAutomationDto) {
    return this.automations.create(null, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Modifier, mettre en pause ou réactiver un e-mail automatique de BlackStore' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAutomationDto) {
    return this.automations.update(null, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Supprimer un e-mail automatique de BlackStore' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.automations.remove(null, id);
  }

  @Post(':id/essai')
  @HttpCode(200)
  @ApiOperation({ summary: 'Recevoir l’e-mail tel que les clients le verront, à l’adresse de l’administrateur' })
  @ApiResponse({ status: 429, description: 'Plus de 5 essais en une heure' })
  async test(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    const { userId } = req.user as { userId: string };
    return this.automations.sendTest(null, id, await this.automations.adminEmail(userId), `admin:${userId}`);
  }
}
