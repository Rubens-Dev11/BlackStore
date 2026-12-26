import {
  Body,
  CanActivate,
  ConflictException,
  Controller,
  Delete,
  ExecutionContext,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SellerAuthGuard } from '../sellers/guards/seller-auth.guard';
import { SellerRequestUser } from '../sellers/strategies/seller-jwt.strategy';
import { SellerPinService } from '../sellers/seller-pin.service';
import { IntegrationsService, Owner } from './integrations.service';
import {
  CreateAdminApiKeyDto,
  CreateApiKeyDto,
  CreateIntegrationDto,
  ModerateIntegrationDto,
  PublicWebhookDto,
  SalesQueryDto,
  UpdateIntegrationDto,
} from './dto/integration.dto';

const NO_STORE = 'Créez d’abord votre boutique : les intégrations transmettent ses ventes.';

// ─────────────────────────────────────────────
// Espace vendeur
// ─────────────────────────────────────────────

@ApiTags('Vendeurs — intégrations')
@ApiBearerAuth()
@Controller('seller/integrations')
@UseGuards(SellerAuthGuard)
export class SellerIntegrationsController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly pins: SellerPinService,
  ) {}

  private async owner(req: Request): Promise<string> {
    const store = await this.integrations.storeOfSeller((req.user as SellerRequestUser).sellerId);
    if (!store) throw new ConflictException(NO_STORE);
    return store.id;
  }

  @Get()
  @ApiOperation({ summary: 'Intégrations (webhooks, Brevo, Mailchimp) et clés d’API de la boutique' })
  async list(@Req() req: Request) {
    const store = await this.integrations.storeOfSeller((req.user as SellerRequestUser).sellerId);
    if (!store) return { owner: null, hasStore: false, integrations: [], apiKeys: [], limits: { integrations: 0, apiKeys: 0 }, events: [], sharedBuyers: 0 };
    return { owner: store.name, hasStore: true, ...(await this.integrations.list(store.id)) };
  }

  @Post()
  @ApiOperation({ summary: 'Ajouter un webhook (la clé de signature n’est donnée qu’ici et via « Afficher la clé »), Brevo ou Mailchimp' })
  async create(@Req() req: Request, @Body() dto: CreateIntegrationDto) {
    return this.integrations.create(await this.owner(req), dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Modifier, mettre en pause ou réactiver une intégration' })
  async update(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateIntegrationDto) {
    return this.integrations.update(await this.owner(req), id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Supprimer une intégration' })
  async remove(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.remove(await this.owner(req), id);
  }

  @Post(':id/essai')
  @HttpCode(200)
  @ApiOperation({ summary: 'Webhook : envoyer une vente fictive ; Brevo/Mailchimp : vérifier la clé et la liste' })
  @ApiResponse({ status: 429, description: 'Plus de 10 essais en une heure' })
  async test(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.sendTest(await this.owner(req), id);
  }

  @Get(':id/envois')
  @ApiOperation({ summary: '30 derniers envois de l’intégration' })
  async deliveries(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.deliveries(await this.owner(req), id);
  }

  @Post(':id/envois/:deliveryId/renvoyer')
  @HttpCode(200)
  @ApiOperation({ summary: 'Renvoyer un envoi en échec' })
  async redeliver(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Param('deliveryId', ParseUUIDPipe) deliveryId: string) {
    return this.integrations.redeliver(await this.owner(req), id, deliveryId);
  }

  @Get(':id/cle')
  @ApiOperation({ summary: 'Clé de signature d’un webhook' })
  async secret(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.revealSecret(await this.owner(req), id);
  }

  @Post('cles-api')
  @ApiOperation({ summary: 'Créer une clé d’API (affichée une seule fois) : code PIN du vendeur demandé' })
  async createKey(@Req() req: Request, @Body() dto: CreateApiKeyDto) {
    const owner = await this.owner(req);
    // Une clé donne accès aux ventes sans mot de passe, même après un changement de mot de passe.
    await this.pins.verify((req.user as SellerRequestUser).sellerId, dto.pin);
    return this.integrations.createKey(owner, dto.name);
  }

  @Delete('cles-api/:id')
  @ApiOperation({ summary: 'Supprimer une clé d’API (les outils qui l’utilisent perdent l’accès)' })
  async removeKey(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.removeKey(await this.owner(req), id);
  }
}

// ─────────────────────────────────────────────
// Administration (intégrations de BlackStore et contrôle de celles des vendeurs)
// ─────────────────────────────────────────────

@ApiTags('Intégrations — administration')
@ApiBearerAuth()
@Controller('admin/integrations')
@UseGuards(JwtAuthGuard)
export class AdminIntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get()
  @ApiOperation({ summary: 'Intégrations et clés d’API de BlackStore (produits vendus par BlackStore)' })
  async list() {
    return { owner: 'BlackStore', hasStore: true, ...(await this.integrations.list(null)) };
  }

  @Get('vendeurs')
  @ApiOperation({ summary: 'Intégrations et clés d’API des vendeurs (200 plus récentes de chaque)' })
  listSellers() {
    return this.integrations.listSellers();
  }

  @Patch('vendeurs/:id')
  @ApiOperation({ summary: 'Retirer ou rétablir l’intégration d’un vendeur' })
  moderate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ModerateIntegrationDto) {
    return this.integrations.moderate(id, dto.disabledByAdmin);
  }

  @Delete('vendeurs/cles-api/:id')
  @ApiOperation({ summary: 'Supprimer la clé d’API d’un vendeur' })
  revokeSellerKey(@Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.revokeSellerKey(id);
  }

  @Post()
  create(@Body() dto: CreateIntegrationDto) {
    return this.integrations.create(null, dto);
  }

  @Post('cles-api')
  createKey(@Body() dto: CreateAdminApiKeyDto) {
    return this.integrations.createKey(null, dto.name, dto.scope);
  }

  @Delete('cles-api/:id')
  removeKey(@Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.removeKey(null, id);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateIntegrationDto) {
    return this.integrations.update(null, id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.remove(null, id);
  }

  @Post(':id/essai')
  @HttpCode(200)
  test(@Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.sendTest(null, id);
  }

  @Get(':id/envois')
  deliveries(@Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.deliveries(null, id);
  }

  @Post(':id/envois/:deliveryId/renvoyer')
  @HttpCode(200)
  redeliver(@Param('id', ParseUUIDPipe) id: string, @Param('deliveryId', ParseUUIDPipe) deliveryId: string) {
    return this.integrations.redeliver(null, id, deliveryId);
  }

  @Get(':id/cle')
  secret(@Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.revealSecret(null, id);
  }
}

// ─────────────────────────────────────────────
// API publique (clé d'API)
// ─────────────────────────────────────────────

interface ApiRequest extends Request {
  apiOwner?: { keyId: string; storeId: Owner };
}

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly integrations: IntegrationsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ApiRequest>();
    const header = req.headers.authorization;
    const key = (header?.startsWith('Bearer ') ? header.slice(7) : (req.headers['x-api-key'] as string | undefined))?.trim();
    if (!key) throw new UnauthorizedException('Clé d’API manquante : en-tête « Authorization: Bearer bs_… ».');
    const owner = await this.integrations.authenticate(key);
    if (!owner) throw new UnauthorizedException('Clé d’API invalide, supprimée, ou boutique non validée.');
    req.apiOwner = owner;
    return true;
  }
}

const owner = (req: ApiRequest): Owner => req.apiOwner?.storeId ?? null;

@ApiTags('API publique v1')
@ApiHeader({ name: 'Authorization', description: 'Bearer bs_… (clé créée dans Intégrations › API)' })
@Controller('public/v1')
@UseGuards(ApiKeyGuard)
export class PublicApiController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get('me')
  @ApiOperation({ summary: 'Boutique de la clé' })
  me(@Req() req: ApiRequest) {
    return this.integrations.ownerInfo(owner(req));
  }

  @Get('products')
  @ApiOperation({ summary: 'Produits de la boutique (500 plus récents)' })
  products(@Req() req: ApiRequest) {
    return this.integrations.listProducts(owner(req));
  }

  @Get('sales')
  @ApiOperation({ summary: 'Ventes payées, les plus récentes d’abord ; le client n’apparaît que s’il a accepté de partager son contact' })
  sales(@Req() req: ApiRequest, @Query() query: SalesQueryDto) {
    return this.integrations.listSales(owner(req), {
      page: query.page ?? 1,
      limit: query.limit ?? 50,
      since: query.since ? new Date(query.since) : undefined,
    });
  }

  @Get('sales/:orderNumber')
  @ApiOperation({ summary: 'Une vente, par son numéro de commande' })
  async sale(@Req() req: ApiRequest, @Param('orderNumber') orderNumber: string) {
    const order = await this.integrations.findSaleOrder(orderNumber.slice(0, 40), owner(req));
    if (!order) throw new NotFoundException('Vente introuvable.');
    return this.integrations.saleView(order, owner(req));
  }

  @Get('webhooks')
  @ApiOperation({ summary: 'Webhooks de la boutique' })
  async webhooks(@Req() req: ApiRequest) {
    const { integrations } = await this.integrations.list(owner(req));
    return { data: integrations.filter((i) => i.kind === 'webhook').map((i) => ({ id: i.id, name: i.name, url: i.url, events: i.events, active: i.isActive })) };
  }

  @Post('webhooks')
  @ApiOperation({ summary: 'Abonner une adresse aux événements (la clé de signature est renvoyée une fois)' })
  async subscribe(@Req() req: ApiRequest, @Body() dto: PublicWebhookDto) {
    const created = await this.integrations.create(owner(req), { kind: 'webhook', url: dto.url, events: dto.events, name: dto.name });
    return { id: created.id, name: created.name, url: created.url, events: created.events, secret: 'signingSecret' in created ? created.signingSecret : null };
  }

  @Delete('webhooks/:id')
  @ApiOperation({ summary: 'Désabonner un webhook' })
  async unsubscribe(@Req() req: ApiRequest, @Param('id', ParseUUIDPipe) id: string) {
    const { integrations } = await this.integrations.list(owner(req));
    if (!integrations.some((i) => i.id === id && i.kind === 'webhook')) throw new NotFoundException('Webhook introuvable.');
    return this.integrations.remove(owner(req), id);
  }
}
