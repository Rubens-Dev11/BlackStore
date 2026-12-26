import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { createHash, randomUUID } from 'crypto';
import { Integration, IntegrationKind, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma';
import { EmailService } from '../email/email.service';
import { PUBLIC_PRODUCT_WHERE } from '../products/product-visibility';
import {
  ApiKeyScope,
  DELIVERY_ATTEMPTS,
  DELIVERY_BACKOFF_MS,
  MAX_API_KEYS_PER_OWNER,
  MAX_CONSECUTIVE_FAILURES,
  MAX_INTEGRATIONS_PER_OWNER,
  WEBHOOK_EVENTS,
  WebhookEvent,
  checkWebhookUrl,
  decryptSecret,
  encryptSecret,
  hashApiKey,
  mailchimpDataCenter,
  maskSecret,
  newApiKey,
  newWebhookSecret,
  signPayload,
  splitName,
} from './integration-rules';
import { HttpResult, requestErrorMessage, safeRequest } from './safe-http';
import { CreateIntegrationDto, UpdateIntegrationDto } from './dto/integration.dto';

export const INTEGRATIONS_QUEUE = 'integrations';

/** Propriétaire : une boutique (son id) ou BlackStore (null). */
export type Owner = string | null;

/** Commande chargée avec ce qu'il faut pour décrire une vente. */
const SALE_INCLUDE = {
  items: {
    include: {
      product: { select: { id: true, name: true, slug: true, storeId: true, store: { select: { name: true, slug: true } } } },
      dispute: { select: { status: true } },
      walletEntries: { where: { type: 'sale' as const }, select: { amount: true } },
    },
    orderBy: { createdAt: 'asc' as const },
  },
} satisfies Prisma.OrderInclude;
type SaleOrder = Prisma.OrderGetPayload<{ include: typeof SALE_INCLUDE }>;

/** Essais de connexion ou d'envoi demandés depuis l'écran : 10 par heure et par intégration. */
const TESTS_PER_HOUR = 10;
/** Appels de l'API publique : 120 par minute et par clé. */
const API_CALLS_PER_MINUTE = 120;

@Injectable()
export class IntegrationsService {
  private readonly logger = new Logger(IntegrationsService.name);
  private readonly jwtSecret: string;
  private readonly tests = new Map<string, number[]>();
  private readonly apiCalls = new Map<string, number[]>();

  constructor(
    @InjectQueue(INTEGRATIONS_QUEUE) private readonly queue: Queue,
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
  ) {
    this.jwtSecret = configService.get<string>('JWT_SECRET') ?? '';
  }

  /** Adresses locales permises (environnement d'essai seulement). */
  private get allowPrivate(): boolean {
    return this.configService.get<string>('INTEGRATIONS_ALLOW_PRIVATE_URLS') === 'true';
  }

  private get storefrontUrl(): string {
    return (this.configService.get<string>('STOREFRONT_URL') ?? 'http://localhost:3001').replace(/\/+$/, '');
  }

  private get brevoUrl(): string {
    return (this.configService.get<string>('BREVO_API_URL') ?? 'https://api.brevo.com/v3').replace(/\/+$/, '');
  }

  private mailchimpUrl(apiKey: string): string {
    const dc = mailchimpDataCenter(apiKey) ?? 'us1';
    return (this.configService.get<string>('MAILCHIMP_API_URL') ?? 'https://{dc}.api.mailchimp.com/3.0').replace('{dc}', dc).replace(/\/+$/, '');
  }

  async storeOfSeller(sellerId: string) {
    return this.prisma.store.findUnique({ where: { sellerId }, select: { id: true, name: true, slug: true } });
  }

  // ─────────────────────────────────────────────
  // Lecture
  // ─────────────────────────────────────────────

  private view(integration: Integration, stats?: { success: number; failed: number }) {
    const secret = integration.kind === 'webhook' ? null : decryptSecret(this.jwtSecret, integration.secret);
    return {
      id: integration.id,
      kind: integration.kind,
      name: integration.name,
      url: integration.url,
      events: integration.events,
      listId: integration.listId,
      apiKeyHint: integration.kind === 'webhook' ? null : maskSecret(secret),
      state: integration.disabledByAdmin ? 'removed' : integration.isActive ? 'active' : 'paused',
      isActive: integration.isActive,
      disabledByAdmin: integration.disabledByAdmin,
      failureCount: integration.failureCount,
      lastSuccessAt: integration.lastSuccessAt,
      lastErrorAt: integration.lastErrorAt,
      lastError: integration.lastError,
      sent30d: stats?.success ?? 0,
      failed30d: stats?.failed ?? 0,
      createdAt: integration.createdAt,
    };
  }

  private async stats(ids: string[]) {
    if (ids.length === 0) return new Map<string, { success: number; failed: number }>();
    const since = new Date(Date.now() - 30 * 24 * 3600_000);
    const rows = await this.prisma.integrationDelivery.groupBy({
      by: ['integrationId', 'status'],
      where: { integrationId: { in: ids }, createdAt: { gte: since }, event: { not: 'test' } },
      _count: { _all: true },
    });
    const map = new Map<string, { success: number; failed: number }>();
    for (const row of rows) {
      const entry = map.get(row.integrationId) ?? { success: 0, failed: 0 };
      if (row.status === 'success') entry.success += row._count._all;
      if (row.status === 'failed') entry.failed += row._count._all;
      map.set(row.integrationId, entry);
    }
    return map;
  }

  private keyView(key: { id: string; name: string; prefix: string; scope: string; lastUsedAt: Date | null; createdAt: Date }) {
    return { id: key.id, name: key.name, hint: `${key.prefix}…`, scope: key.scope, lastUsedAt: key.lastUsedAt, createdAt: key.createdAt };
  }

  async list(owner: Owner) {
    const [integrations, keys, sharedBuyers] = await Promise.all([
      this.prisma.integration.findMany({ where: { storeId: owner }, orderBy: { createdAt: 'asc' } }),
      this.prisma.apiKey.findMany({ where: { storeId: owner }, orderBy: { createdAt: 'asc' } }),
      this.prisma.order.count({
        where: { shareContact: true, status: { in: ['paid', 'refunded'] }, items: { some: { product: { storeId: owner } } } },
      }),
    ]);
    const stats = await this.stats(integrations.map((i) => i.id));
    return {
      integrations: integrations.map((i) => this.view(i, stats.get(i.id))),
      apiKeys: keys.map((k) => this.keyView(k)),
      limits: { integrations: MAX_INTEGRATIONS_PER_OWNER, apiKeys: MAX_API_KEYS_PER_OWNER },
      events: WEBHOOK_EVENTS,
      sharedBuyers,
    };
  }

  private async owned(owner: Owner, id: string) {
    const integration = await this.prisma.integration.findFirst({ where: { id, storeId: owner } });
    if (!integration) throw new NotFoundException('Intégration introuvable.');
    return integration;
  }

  async deliveries(owner: Owner, id: string) {
    await this.owned(owner, id);
    const rows = await this.prisma.integrationDelivery.findMany({
      where: { integrationId: id },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { id: true, event: true, reference: true, status: true, attempts: true, responseCode: true, error: true, createdAt: true, updatedAt: true },
    });
    return { deliveries: rows };
  }

  /** Clé de signature d'un webhook, pour la recopier dans Zapier, Make ou n8n. */
  async revealSecret(owner: Owner, id: string) {
    const integration = await this.owned(owner, id);
    if (integration.kind !== 'webhook') throw new BadRequestException('Seuls les webhooks ont une clé de signature.');
    const secret = decryptSecret(this.jwtSecret, integration.secret);
    if (!secret) throw new ConflictException('Clé illisible : supprimez ce webhook et recréez-le.');
    return { secret };
  }

  // ─────────────────────────────────────────────
  // Création et modification
  // ─────────────────────────────────────────────

  private checkedEvents(events: string[] | undefined): string[] {
    const list = [...new Set(events ?? [...WEBHOOK_EVENTS])];
    if (list.length === 0) throw new BadRequestException('Choisissez au moins un événement.');
    return list;
  }

  private checkedUrl(raw: string | undefined): string {
    if (!raw?.trim()) throw new BadRequestException('Collez l’adresse du webhook donnée par Zapier, Make ou n8n.');
    const checked = checkWebhookUrl(raw, this.allowPrivate);
    if ('error' in checked) throw new BadRequestException(checked.error);
    return checked.url;
  }

  /** Vérifie la clé et la liste auprès de Brevo ou Mailchimp ; renvoie le nom de la liste. */
  private async verifyList(kind: IntegrationKind, apiKey: string, listId: string): Promise<{ name: string; members: number | null }> {
    let result: HttpResult;
    try {
      if (kind === 'brevo') {
        if (!/^\d{1,10}$/.test(listId)) throw new BadRequestException('Le numéro de liste Brevo est un nombre (Contacts › Listes, colonne « ID »).');
        result = await safeRequest('GET', `${this.brevoUrl}/contacts/lists/${listId}`, {
          headers: { 'api-key': apiKey, accept: 'application/json' },
          allowPrivate: this.allowPrivate,
        });
      } else {
        if (!mailchimpDataCenter(apiKey)) throw new BadRequestException('Clé Mailchimp invalide : elle se termine par « -us » suivi d’un numéro (ex. …-us21).');
        if (!/^[a-zA-Z0-9]{4,20}$/.test(listId)) throw new BadRequestException('Identifiant d’audience Mailchimp invalide (Audience › Paramètres › « Audience ID »).');
        result = await safeRequest('GET', `${this.mailchimpUrl(apiKey)}/lists/${listId}`, {
          headers: { authorization: `Basic ${Buffer.from(`blackstore:${apiKey}`).toString('base64')}`, accept: 'application/json' },
          allowPrivate: this.allowPrivate,
        });
      }
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new HttpException(`${kind === 'brevo' ? 'Brevo' : 'Mailchimp'} ne répond pas : ${requestErrorMessage(error)}`, HttpStatus.BAD_GATEWAY);
    }
    const tool = kind === 'brevo' ? 'Brevo' : 'Mailchimp';
    if (result.status === 401 || result.status === 403) throw new BadRequestException(`${tool} refuse cette clé d’API : vérifiez-la (ou créez-en une nouvelle).`);
    if (result.status === 404) throw new BadRequestException(`Liste introuvable dans ${tool} : vérifiez son numéro.`);
    if (result.status < 200 || result.status >= 300) throw new HttpException(`${tool} a répondu ${result.status} : réessayez plus tard.`, HttpStatus.BAD_GATEWAY);
    try {
      const body = JSON.parse(result.body) as { name?: string; totalSubscribers?: number; uniqueSubscribers?: number; stats?: { member_count?: number } };
      return { name: String(body.name ?? listId).slice(0, 40), members: body.uniqueSubscribers ?? body.totalSubscribers ?? body.stats?.member_count ?? null };
    } catch {
      return { name: listId, members: null };
    }
  }

  async create(owner: Owner, dto: CreateIntegrationDto) {
    const count = await this.prisma.integration.count({ where: { storeId: owner } });
    if (count >= MAX_INTEGRATIONS_PER_OWNER) {
      throw new ConflictException(`${MAX_INTEGRATIONS_PER_OWNER} intégrations au plus : supprimez-en une avant d’en ajouter une autre.`);
    }
    if (dto.kind === 'webhook') {
      const url = this.checkedUrl(dto.url);
      const events = this.checkedEvents(dto.events);
      const secret = newWebhookSecret();
      const integration = await this.prisma.integration.create({
        data: { storeId: owner, kind: 'webhook', name: dto.name?.trim() || `Webhook ${new URL(url).hostname}`.slice(0, 60), url, events, secret: encryptSecret(this.jwtSecret, secret) },
      });
      return { ...this.view(integration), signingSecret: secret };
    }
    const apiKey = dto.apiKey?.trim();
    const listId = dto.listId?.trim();
    if (!apiKey || !listId) throw new BadRequestException('Indiquez la clé d’API et le numéro de la liste.');
    const list = await this.verifyList(dto.kind, apiKey, listId);
    const tool = dto.kind === 'brevo' ? 'Brevo' : 'Mailchimp';
    const integration = await this.prisma.integration.create({
      data: {
        storeId: owner,
        kind: dto.kind,
        name: (dto.name?.trim() || `${tool} — ${list.name}`).slice(0, 60),
        events: ['sale.completed'],
        secret: encryptSecret(this.jwtSecret, apiKey),
        listId,
      },
    });
    return this.view(integration);
  }

  async update(owner: Owner, id: string, dto: UpdateIntegrationDto) {
    const integration = await this.owned(owner, id);
    if (dto.isActive === true && integration.disabledByAdmin) {
      throw new ConflictException('Cette intégration a été retirée par BlackStore : elle ne peut pas être réactivée.');
    }
    const data: Prisma.IntegrationUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim() || integration.name;
    if (integration.kind === 'webhook') {
      if (dto.url !== undefined) data.url = this.checkedUrl(dto.url);
      if (dto.events !== undefined) data.events = this.checkedEvents(dto.events);
    } else if (dto.apiKey !== undefined || dto.listId !== undefined) {
      const apiKey = dto.apiKey?.trim() || decryptSecret(this.jwtSecret, integration.secret);
      const listId = dto.listId?.trim() || integration.listId;
      if (!apiKey || !listId) throw new BadRequestException('Indiquez la clé d’API et le numéro de la liste.');
      await this.verifyList(integration.kind, apiKey, listId);
      data.secret = encryptSecret(this.jwtSecret, apiKey);
      data.listId = listId;
    }
    if (dto.isActive !== undefined) {
      data.isActive = dto.isActive;
      // Réactivée : on repart de zéro (l'utilisateur a corrigé le problème).
      if (dto.isActive) Object.assign(data, { failureCount: 0, lastError: null, lastErrorAt: null });
    }
    const updated = await this.prisma.integration.update({ where: { id }, data });
    return this.view(updated);
  }

  async remove(owner: Owner, id: string) {
    await this.owned(owner, id);
    await this.prisma.integration.delete({ where: { id } });
    return { deleted: true };
  }

  private allowTest(key: string, perHour: number) {
    const now = Date.now();
    const recent = (this.tests.get(key) ?? []).filter((t) => now - t < 3600_000);
    if (recent.length >= perHour) {
      throw new HttpException(`${perHour} essais par heure au plus : réessayez un peu plus tard.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    this.tests.set(key, recent);
  }

  /** Essai depuis l'écran : vente fictive envoyée au webhook, ou vérification de la liste Brevo/Mailchimp. */
  async sendTest(owner: Owner, id: string) {
    const integration = await this.owned(owner, id);
    this.allowTest(id, TESTS_PER_HOUR);
    if (integration.kind !== 'webhook') {
      const apiKey = decryptSecret(this.jwtSecret, integration.secret);
      if (!apiKey || !integration.listId) throw new ConflictException('Clé illisible : indiquez de nouveau la clé d’API.');
      const list = await this.verifyList(integration.kind, apiKey, integration.listId);
      return {
        ok: true,
        message: `Connexion réussie : liste « ${list.name} »${list.members !== null ? ` (${list.members} contact${list.members > 1 ? 's' : ''})` : ''}.`,
      };
    }
    const owners = owner ? await this.prisma.store.findUnique({ where: { id: owner }, select: { name: true, slug: true } }) : null;
    const deliveryId = randomUUID();
    const body = {
      id: deliveryId,
      event: 'test' as WebhookEvent,
      created_at: new Date().toISOString(),
      test: true,
      data: this.sampleSale(owners),
    };
    const delivery = await this.prisma.integrationDelivery.create({
      data: { id: deliveryId, integrationId: id, event: 'test', reference: null, payload: body as unknown as Prisma.InputJsonValue },
    });
    const result = await this.attempt(integration, delivery.id, body);
    await this.prisma.integrationDelivery.update({
      where: { id: delivery.id },
      data: { status: result.ok ? 'success' : 'failed', attempts: 1, responseCode: result.status ?? null, error: result.ok ? null : result.error },
    });
    return result.ok
      ? { ok: true, status: result.status, message: `Essai reçu (réponse ${result.status}).` }
      : { ok: false, status: result.status ?? null, message: result.error };
  }

  /** Renvoyer un envoi en échec (après avoir corrigé l'outil). */
  async redeliver(owner: Owner, id: string, deliveryId: string) {
    const integration = await this.owned(owner, id);
    if (!integration.isActive || integration.disabledByAdmin) throw new ConflictException('Réactivez d’abord l’intégration.');
    const delivery = await this.prisma.integrationDelivery.findFirst({ where: { id: deliveryId, integrationId: id } });
    if (!delivery) throw new NotFoundException('Envoi introuvable.');
    if (delivery.event === 'test') throw new BadRequestException('Utilisez « Envoyer un essai » pour un nouvel essai.');
    if (delivery.status !== 'failed') throw new ConflictException('Cet envoi n’est pas en échec.');
    await this.prisma.integrationDelivery.update({ where: { id: deliveryId }, data: { status: 'pending', error: null } });
    await this.enqueue(deliveryId, `${deliveryId}-${Date.now()}`);
    return { queued: true };
  }

  // ─────────────────────────────────────────────
  // Clés d'API
  // ─────────────────────────────────────────────

  async createKey(owner: Owner, name: string, scope: ApiKeyScope = 'store') {
    // Une clé des agents voit toute la place de marché : jamais pour une boutique.
    if (scope === 'agents' && owner !== null) throw new BadRequestException('Seul l’administrateur peut créer une clé pour les agents.');
    const count = await this.prisma.apiKey.count({ where: { storeId: owner } });
    if (count >= MAX_API_KEYS_PER_OWNER) throw new ConflictException(`${MAX_API_KEYS_PER_OWNER} clés au plus : supprimez-en une avant d’en créer une autre.`);
    const { key, prefix, hash } = newApiKey();
    const created = await this.prisma.apiKey.create({ data: { storeId: owner, name: name.trim(), prefix, keyHash: hash, scope } });
    return { ...this.keyView(created), key };
  }

  async removeKey(owner: Owner, id: string) {
    const deleted = await this.prisma.apiKey.deleteMany({ where: { id, storeId: owner } });
    if (deleted.count === 0) throw new NotFoundException('Clé introuvable.');
    return { deleted: true };
  }

  /** Clé de l'API publique → propriétaire. Une boutique dont le vendeur n'est pas validé n'a pas accès. */
  async authenticate(key: string, scope: ApiKeyScope = 'store'): Promise<{ keyId: string; storeId: Owner } | null> {
    if (!key.startsWith('bs_') || key.length > 80) return null;
    const found = await this.prisma.apiKey.findUnique({
      where: { keyHash: hashApiKey(key) },
      select: { id: true, storeId: true, scope: true, lastUsedAt: true, store: { select: { seller: { select: { status: true } } } } },
    });
    // Une clé ne sert que là où elle a été prévue : boutique (public/v1) ou agents (agents/v1).
    if (!found || found.scope !== scope) return null;
    if (scope === 'agents' && found.storeId) return null;
    if (found.storeId && found.store?.seller.status !== 'approved') return null;
    const now = Date.now();
    const calls = (this.apiCalls.get(found.id) ?? []).filter((t) => now - t < 60_000);
    if (calls.length >= API_CALLS_PER_MINUTE) {
      throw new HttpException(`${API_CALLS_PER_MINUTE} appels par minute au plus : ralentissez.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    calls.push(now);
    this.apiCalls.set(found.id, calls);
    if (!found.lastUsedAt || now - found.lastUsedAt.getTime() > 60_000) {
      await this.prisma.apiKey.update({ where: { id: found.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    }
    return { keyId: found.id, storeId: found.storeId };
  }

  // ─────────────────────────────────────────────
  // Administration
  // ─────────────────────────────────────────────

  async listSellers() {
    const [integrations, keys] = await Promise.all([
      this.prisma.integration.findMany({
        where: { storeId: { not: null } },
        include: { store: { select: { name: true, slug: true } } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      this.prisma.apiKey.findMany({
        where: { storeId: { not: null } },
        include: { store: { select: { name: true, slug: true } } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    ]);
    const stats = await this.stats(integrations.map((i) => i.id));
    return {
      integrations: integrations.map((i) => ({
        ...this.view(i, stats.get(i.id)),
        // L'adresse complète d'un webhook peut contenir un jeton : l'admin n'en voit que le domaine.
        url: i.url ? new URL(i.url).hostname : null,
        store: i.store,
      })),
      apiKeys: keys.map((k) => ({ ...this.keyView(k), store: k.store })),
    };
  }

  async moderate(id: string, disabledByAdmin: boolean) {
    const integration = await this.prisma.integration.findFirst({ where: { id, storeId: { not: null } } });
    if (!integration) throw new NotFoundException('Intégration introuvable.');
    const updated = await this.prisma.integration.update({
      where: { id },
      data: disabledByAdmin ? { disabledByAdmin: true, isActive: false } : { disabledByAdmin: false },
    });
    return this.view(updated);
  }

  async revokeSellerKey(id: string) {
    const deleted = await this.prisma.apiKey.deleteMany({ where: { id, storeId: { not: null } } });
    if (deleted.count === 0) throw new NotFoundException('Clé introuvable.');
    return { deleted: true };
  }

  // ─────────────────────────────────────────────
  // Description d'une vente (webhooks et API publique)
  // ─────────────────────────────────────────────

  private storeInfo(store: { name: string; slug: string } | null) {
    return store
      ? { name: store.name, slug: store.slug, url: `${this.storefrontUrl}/boutique/${store.slug}` }
      : { name: 'BlackStore', slug: null, url: this.storefrontUrl };
  }

  /** La vente vue par un propriétaire : seulement ses articles ; le client seulement s'il a accepté. */
  saleView(order: SaleOrder, owner: Owner) {
    const items = order.items.filter((item) => item.product.storeId === owner);
    const refunded = (item: SaleOrder['items'][number]) => item.dispute?.status === 'accepted' || item.dispute?.status === 'refunded';
    const refundedCount = items.filter(refunded).length;
    const name = splitName(order.buyerName);
    return {
      order_number: order.orderNumber,
      status: refundedCount === 0 ? 'paid' : refundedCount === items.length ? 'refunded' : 'partially_refunded',
      paid_at: order.paidAt?.toISOString() ?? null,
      currency: order.currency,
      total: items.reduce((sum, item) => sum + item.priceAtPurchase, 0),
      discount: items.reduce((sum, item) => sum + item.discountAmount, 0),
      earnings: items.reduce((sum, item) => sum + (owner ? (item.walletEntries[0]?.amount ?? 0) : item.priceAtPurchase), 0),
      promo_code: items.some((item) => item.discountAmount > 0) ? order.promoCodeText : null,
      contact_shared: order.shareContact,
      customer: order.shareContact
        ? { name: order.buyerName, first_name: name.first, last_name: name.last, email: order.buyerEmail }
        : null,
      store: this.storeInfo(items[0]?.product.store ?? null),
      items: items.map((item) => ({
        id: item.id,
        product_id: item.product.id,
        name: item.product.name,
        url: `${this.storefrontUrl}/produits/${item.product.slug}`,
        price: item.priceAtPurchase,
        discount: item.discountAmount,
        earnings: owner ? (item.walletEntries[0]?.amount ?? 0) : item.priceAtPurchase,
        refunded: refunded(item),
      })),
      source: { utm_source: order.utmSource, utm_medium: order.utmMedium, utm_campaign: order.utmCampaign },
    };
  }

  private sampleSale(store: { name: string; slug: string } | null) {
    return {
      order_number: 'BS-2026-00000',
      status: 'paid',
      paid_at: new Date().toISOString(),
      currency: 'XAF',
      total: 5000,
      discount: 0,
      earnings: store ? 4500 : 5000,
      promo_code: null,
      contact_shared: true,
      customer: { name: 'Awa Exemple', first_name: 'Awa', last_name: 'Exemple', email: 'awa@example.com' },
      store: this.storeInfo(store),
      items: [{ id: '00000000-0000-4000-8000-000000000000', product_id: '00000000-0000-4000-8000-000000000001', name: 'Produit d’essai', url: `${this.storefrontUrl}/produits/essai`, price: 5000, discount: 0, earnings: store ? 4500 : 5000, refunded: false }],
      source: { utm_source: null, utm_medium: null, utm_campaign: null },
    };
  }

  /** Produits du propriétaire, en vente ou non. */
  async listProducts(owner: Owner) {
    const [products, visible] = await Promise.all([
      this.prisma.product.findMany({
        where: { storeId: owner },
        select: { id: true, name: true, slug: true, price: true, originalPrice: true, coverImageUrl: true, reviewStatus: true, isActive: true, createdAt: true, updatedAt: true },
        orderBy: { createdAt: 'desc' },
        take: 500,
      }),
      this.prisma.product.findMany({ where: { storeId: owner, ...PUBLIC_PRODUCT_WHERE }, select: { id: true } }),
    ]);
    const visibleIds = new Set(visible.map((p) => p.id));
    return {
      data: products.map((p) => ({
        id: p.id,
        name: p.name,
        url: `${this.storefrontUrl}/produits/${p.slug}`,
        price: p.price,
        original_price: p.originalPrice,
        currency: 'XAF',
        cover_image_url: p.coverImageUrl,
        on_sale: visibleIds.has(p.id),
        review_status: p.reviewStatus,
        created_at: p.createdAt.toISOString(),
        updated_at: p.updatedAt.toISOString(),
      })),
    };
  }

  async ownerInfo(owner: Owner) {
    const store = owner ? await this.prisma.store.findUnique({ where: { id: owner }, select: { name: true, slug: true } }) : null;
    return { store: this.storeInfo(store), currency: 'XAF', events: WEBHOOK_EVENTS };
  }

  async findSaleOrder(orderNumber: string, owner: Owner) {
    return this.prisma.order.findFirst({
      where: { orderNumber, status: { in: ['paid', 'refunded'] }, items: { some: { product: { storeId: owner } } } },
      include: SALE_INCLUDE,
    });
  }

  async listSales(owner: Owner, options: { page: number; limit: number; since?: Date }) {
    const where: Prisma.OrderWhereInput = {
      status: { in: ['paid', 'refunded'] },
      items: { some: { product: { storeId: owner } } },
      ...(options.since ? { paidAt: { gte: options.since } } : {}),
    };
    const rows = await this.prisma.order.findMany({
      where,
      include: SALE_INCLUDE,
      orderBy: [{ paidAt: 'desc' }, { id: 'asc' }],
      skip: (options.page - 1) * options.limit,
      take: options.limit + 1,
    });
    return {
      data: rows.slice(0, options.limit).map((order) => this.saleView(order, owner)),
      page: options.page,
      limit: options.limit,
      has_more: rows.length > options.limit,
    };
  }

  // ─────────────────────────────────────────────
  // Événements : vente payée, article remboursé
  // ─────────────────────────────────────────────

  private activeFor(owner: Owner) {
    return this.prisma.integration.findMany({
      where: {
        storeId: owner,
        isActive: true,
        disabledByAdmin: false,
        ...(owner ? { store: { seller: { status: 'approved' } } } : {}),
      },
    });
  }

  /** Vente payée : chaque boutique de la commande (et BlackStore) reçoit sa part. Ne lève jamais d'erreur. */
  async saleCompleted(orderId: string): Promise<void> {
    try {
      const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: SALE_INCLUDE });
      if (!order || order.status !== 'paid') return;
      const owners = [...new Set(order.items.map((item) => item.product.storeId))];
      for (const owner of owners) {
        const integrations = await this.activeFor(owner);
        if (integrations.length === 0) continue;
        const sale = this.saleView(order, owner);
        for (const integration of integrations) {
          if (integration.kind === 'webhook') {
            if (integration.events.includes('sale.completed')) {
              await this.record(integration.id, 'sale.completed', order.orderNumber, sale);
            }
          } else if (order.shareContact) {
            // Brevo, Mailchimp : seulement les acheteurs qui ont accepté de partager leur contact.
            const name = splitName(order.buyerName);
            await this.record(integration.id, 'contact', order.orderNumber, {
              email: order.buyerEmail,
              first_name: name.first,
              last_name: name.last,
              order_number: order.orderNumber,
            });
          }
        }
      }
    } catch (error) {
      this.logger.error(`Intégrations : vente ${orderId} non transmise`, error instanceof Error ? error.stack : String(error));
    }
  }

  /** Article remboursé (litige accepté). Ne lève jamais d'erreur. */
  async saleRefunded(orderItemId: string): Promise<void> {
    try {
      const item = await this.prisma.orderItem.findUnique({ where: { id: orderItemId }, select: { orderId: true, product: { select: { storeId: true } } } });
      if (!item) return;
      const owner = item.product.storeId;
      const integrations = (await this.activeFor(owner)).filter((i) => i.kind === 'webhook' && i.events.includes('sale.refunded'));
      if (integrations.length === 0) return;
      const order = await this.prisma.order.findUnique({ where: { id: item.orderId }, include: SALE_INCLUDE });
      if (!order) return;
      const sale = this.saleView(order, owner);
      const refundedItem = sale.items.find((i) => i.id === orderItemId);
      for (const integration of integrations) {
        await this.record(integration.id, 'sale.refunded', orderItemId, {
          ...sale,
          refunded_item: refundedItem ?? null,
          refunded_amount: refundedItem?.price ?? 0,
          refunded_at: new Date().toISOString(),
        });
      }
    } catch (error) {
      this.logger.error(`Intégrations : remboursement ${orderItemId} non transmis`, error instanceof Error ? error.stack : String(error));
    }
  }

  /** Enregistre l'envoi (une seule fois par événement et par vente) puis le confie à la file. */
  private async record(integrationId: string, event: string, reference: string, data: unknown) {
    const id = randomUUID();
    const payload = event === 'contact' ? data : { id, event, created_at: new Date().toISOString(), data };
    try {
      await this.prisma.integrationDelivery.create({
        data: { id, integrationId, event, reference, payload: payload as Prisma.InputJsonValue },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return;
      throw error;
    }
    await this.enqueue(id, id);
  }

  private async enqueue(deliveryId: string, jobId: string) {
    await this.queue.add(
      'envoi',
      { deliveryId },
      {
        jobId,
        attempts: DELIVERY_ATTEMPTS,
        backoff: { type: 'exponential', delay: Number(this.configService.get('INTEGRATION_RETRY_MS') ?? DELIVERY_BACKOFF_MS) },
        removeOnComplete: 200,
        removeOnFail: 200,
      },
    );
  }

  // ─────────────────────────────────────────────
  // Envoi (file d'attente)
  // ─────────────────────────────────────────────

  /**
   * Un essai d'envoi. Lève une erreur pour que la file réessaie plus tard (1 min, 2, 4… 8 essais) ;
   * au dernier essai, l'envoi passe « en échec ».
   */
  async deliver(deliveryId: string, attemptsMade: number, maxAttempts: number): Promise<void> {
    const delivery = await this.prisma.integrationDelivery.findUnique({ where: { id: deliveryId }, include: { integration: true } });
    if (!delivery || delivery.status === 'success') return;
    const integration = delivery.integration;
    if (!integration.isActive || integration.disabledByAdmin) {
      await this.prisma.integrationDelivery.update({ where: { id: deliveryId }, data: { status: 'failed', error: 'Intégration en pause : envoi annulé.' } });
      return;
    }
    const result = await this.attempt(integration, deliveryId, delivery.payload as Record<string, unknown>);
    const attempts = delivery.attempts + 1;
    if (result.ok) {
      await this.prisma.$transaction([
        this.prisma.integrationDelivery.update({ where: { id: deliveryId }, data: { status: 'success', attempts, responseCode: result.status ?? null, error: null } }),
        this.prisma.integration.update({ where: { id: integration.id }, data: { failureCount: 0, lastSuccessAt: new Date() } }),
      ]);
      return;
    }
    let paused = false;
    if (result.countsAsFailure) {
      const updated = await this.prisma.integration.update({
        where: { id: integration.id },
        data: { failureCount: { increment: 1 }, lastErrorAt: new Date(), lastError: result.error.slice(0, 300) },
      });
      if (result.gone || updated.failureCount >= MAX_CONSECUTIVE_FAILURES) {
        await this.pause(updated, result.gone ? result.error : `${updated.failureCount} échecs d’affilée. Dernière erreur : ${result.error}`);
        paused = true;
      }
    }
    // Dernier essai : erreur définitive, intégration mise en pause, ou essais épuisés.
    const last = paused || !result.retry || attemptsMade + 1 >= maxAttempts;
    await this.prisma.integrationDelivery.update({
      where: { id: deliveryId },
      data: { status: last ? 'failed' : 'pending', attempts, responseCode: result.status ?? null, error: result.error },
    });
    if (!last) throw new Error(result.error);
  }

  /** Mise en pause automatique, avec un e-mail au propriétaire. */
  private async pause(integration: Integration, reason: string) {
    const paused = await this.prisma.integration.updateMany({ where: { id: integration.id, isActive: true }, data: { isActive: false, lastError: reason.slice(0, 300) } });
    if (paused.count === 0) return;
    this.logger.warn(`Intégration ${integration.id} mise en pause : ${reason}`);
    const appUrl = (this.configService.get<string>('SELLER_APP_URL') ?? 'http://localhost:3002').replace(/\/+$/, '');
    try {
      if (integration.storeId) {
        const store = await this.prisma.store.findUnique({ where: { id: integration.storeId }, select: { seller: { select: { email: true, firstName: true } } } });
        if (store) await this.emailService.sendIntegrationPaused(store.seller.email, store.seller.firstName, integration.name, reason, `${appUrl}/vendeur/integrations`);
      } else {
        const admin = await this.prisma.admin.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' }, select: { email: true } });
        if (admin) await this.emailService.sendIntegrationPaused(admin.email, null, integration.name, reason, `${appUrl}/integrations`);
      }
    } catch (error) {
      this.logger.error(`Avis de mise en pause de l'intégration ${integration.id}`, error instanceof Error ? error.stack : String(error));
    }
  }

  /** Un appel à l'outil, sans rien enregistrer. */
  private async attempt(
    integration: Integration,
    deliveryId: string,
    payload: Record<string, unknown>,
  ): Promise<{ ok: true; status?: number } | { ok: false; status?: number; error: string; retry: boolean; countsAsFailure: boolean; gone?: boolean }> {
    const secret = decryptSecret(this.jwtSecret, integration.secret);
    if (!secret) return { ok: false, error: 'Clé illisible : indiquez-la de nouveau.', retry: false, countsAsFailure: true };
    try {
      if (integration.kind === 'webhook') return await this.postWebhook(integration, deliveryId, secret, payload);
      if (integration.kind === 'brevo') return await this.addBrevoContact(integration, secret, payload);
      return await this.addMailchimpMember(integration, secret, payload);
    } catch (error) {
      return { ok: false, error: requestErrorMessage(error), retry: true, countsAsFailure: true };
    }
  }

  private async postWebhook(integration: Integration, deliveryId: string, secret: string, payload: Record<string, unknown>) {
    if (!integration.url) return { ok: false as const, error: 'Adresse manquante.', retry: false, countsAsFailure: true };
    // L'adresse est revérifiée (règles du moment) avant chaque envoi.
    const checked = checkWebhookUrl(integration.url, this.allowPrivate);
    if ('error' in checked) return { ok: false as const, error: checked.error, retry: false, countsAsFailure: true };
    const body = JSON.stringify(payload);
    const result = await safeRequest('POST', checked.url, {
      headers: {
        'content-type': 'application/json',
        'user-agent': 'BlackStore-Webhooks/1.0',
        'x-blackstore-event': String(payload.event ?? ''),
        'x-blackstore-delivery': deliveryId,
        'x-blackstore-signature': signPayload(secret, body, Math.floor(Date.now() / 1000)),
      },
      body,
      allowPrivate: this.allowPrivate,
    });
    if (result.status >= 200 && result.status < 300) return { ok: true as const, status: result.status };
    if (result.status === 410) {
      return { ok: false as const, status: 410, error: 'L’outil indique que cette adresse n’existe plus (410) : webhook mis en pause.', retry: false, countsAsFailure: true, gone: true };
    }
    if (result.status >= 300 && result.status < 400) {
      return { ok: false as const, status: result.status, error: `Redirection (${result.status}) non suivie : copiez l’adresse finale du webhook.`, retry: false, countsAsFailure: true };
    }
    return { ok: false as const, status: result.status, error: `L’outil a répondu ${result.status}.`, retry: true, countsAsFailure: true };
  }

  private contactOf(payload: Record<string, unknown>) {
    return { email: String(payload.email ?? ''), first: String(payload.first_name ?? ''), last: String(payload.last_name ?? '') };
  }

  private async addBrevoContact(integration: Integration, apiKey: string, payload: Record<string, unknown>) {
    const contact = this.contactOf(payload);
    const send = (withAttributes: boolean) =>
      safeRequest('POST', `${this.brevoUrl}/contacts`, {
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          email: contact.email,
          ...(withAttributes ? { attributes: { FIRSTNAME: contact.first, LASTNAME: contact.last } } : {}),
          listIds: [Number(integration.listId)],
          updateEnabled: true,
        }),
        allowPrivate: this.allowPrivate,
      });
    let result = await send(true);
    // Compte sans les champs FIRSTNAME/LASTNAME : on ajoute au moins l'e-mail.
    if (result.status === 400 && /attribute/i.test(result.body)) result = await send(false);
    return this.listResult('Brevo', result);
  }

  private async addMailchimpMember(integration: Integration, apiKey: string, payload: Record<string, unknown>) {
    const contact = this.contactOf(payload);
    const hash = createHash('md5').update(contact.email.toLowerCase()).digest('hex');
    const send = (withNames: boolean) =>
      safeRequest('PUT', `${this.mailchimpUrl(apiKey)}/lists/${integration.listId}/members/${hash}`, {
        headers: { authorization: `Basic ${Buffer.from(`blackstore:${apiKey}`).toString('base64')}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          email_address: contact.email,
          status_if_new: 'subscribed',
          ...(withNames ? { merge_fields: { FNAME: contact.first, LNAME: contact.last } } : {}),
        }),
        allowPrivate: this.allowPrivate,
      });
    let result = await send(true);
    if (result.status === 400 && /merge/i.test(result.body)) result = await send(false);
    return this.listResult('Mailchimp', result);
  }

  private listResult(tool: string, result: HttpResult) {
    if (result.status >= 200 && result.status < 300) return { ok: true as const, status: result.status };
    if (result.status === 401 || result.status === 403) {
      return { ok: false as const, status: result.status, error: `${tool} refuse la clé d’API (supprimée ou modifiée ?).`, retry: false, countsAsFailure: true };
    }
    if (result.status === 404) {
      return { ok: false as const, status: 404, error: `Liste introuvable dans ${tool} (supprimée ?).`, retry: false, countsAsFailure: true };
    }
    if (result.status === 400) {
      // Problème propre à ce contact (adresse refusée, désinscrit chez l'outil…) : l'intégration va bien.
      let detail = '';
      try {
        const body = JSON.parse(result.body) as { message?: string; detail?: string };
        detail = String(body.message ?? body.detail ?? '').slice(0, 150);
      } catch {
        /* réponse illisible */
      }
      return { ok: false as const, status: 400, error: `${tool} a refusé ce contact${detail ? ` : ${detail}` : '.'}`, retry: false, countsAsFailure: false };
    }
    return { ok: false as const, status: result.status, error: `${tool} a répondu ${result.status}.`, retry: true, countsAsFailure: true };
  }
}
