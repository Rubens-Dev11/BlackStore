import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { AutomationTrigger, EmailAutomation, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma';
import { EmailService } from '../email/email.service';
import { PUBLIC_PRODUCT_WHERE } from '../products/product-visibility';
import { maskEmail, unsubscribeKey, unsubscribeToken } from '../announcements/unsubscribe-token';
import {
  AUTOMATION_UTM_SOURCE,
  BUTTON_MAX,
  CATCH_UP_HOURS,
  cleanText,
  DELAY_LIMITS,
  fillPlaceholders,
  firstName,
  MAX_AUTOMATIONS_PER_OWNER,
  MAX_PER_ADDRESS_PER_DAY,
  MESSAGE_MAX,
  SAME_AUTOMATION_GAP_HOURS,
  SUBJECT_MAX,
} from './automation-rules';
import { CreateAutomationDto, UpdateAutomationDto } from './dto/automation.dto';

export const AUTOMATIONS_QUEUE = 'email-automations';

const HOUR = 3_600_000;
/** Un tour toutes les 10 minutes (AUTOMATION_TICK_MS le raccourcit pour les essais). */
const DEFAULT_TICK_MS = 10 * 60_000;
/** Un e-mail par seconde : ménage le serveur d'envoi (AUTOMATION_SEND_INTERVAL_MS pour les essais). */
const DEFAULT_SEND_INTERVAL_MS = 1000;
/** Au plus 300 e-mails par tour : le reste part au tour suivant. */
const MAX_SENDS_PER_TICK = 300;
/** Un envoi refusé par le serveur d'e-mail est retenté 2 fois, à 30 minutes d'écart au moins. */
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 30 * 60_000;
/** « M'envoyer un essai » : 5 par heure et par compte. */
const TEST_SENDS_PER_HOUR = 5;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type AutomationWithOwner = EmailAutomation & { store: { name: string; slug: string } | null };
type DueOrder = {
  id: string;
  buyerName: string;
  buyerEmail: string;
  createdAt: Date;
  items: { product: { id: string; name: string; slug: string } }[];
};
type Outcome = 'sent' | 'failed' | 'skipped';

const NO_OWNER_PRODUCT = 'Ce produit n’est pas dans votre boutique.';

/**
 * Automatisations d'e-mails : chaque boutique (et BlackStore pour ses propres produits) écrit à ses clients
 * un temps après un achat, ou relance une commande restée sans paiement. Un tour régulier (file d'attente)
 * cherche les commandes arrivées à échéance ; chaque commande ne reçoit qu'une fois chaque automatisation,
 * les adresses désinscrites ne reçoivent rien, et une même adresse reçoit au plus 3 e-mails automatiques
 * d'une boutique par 24 h.
 */
@Injectable()
export class AutomationsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AutomationsService.name);
  private readonly unsubscribeKey: Buffer;
  private readonly tickMs: number;
  private readonly sendIntervalMs: number;
  /** Essais envoyés par compte (heures d'envoi), gardés en mémoire : une seule API tourne. */
  private readonly testSends = new Map<string, number[]>();

  constructor(
    @InjectQueue(AUTOMATIONS_QUEUE) private readonly queue: Queue,
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
  ) {
    this.unsubscribeKey = unsubscribeKey(configService.get<string>('JWT_SECRET') ?? '');
    const tick = Number(configService.get<string>('AUTOMATION_TICK_MS'));
    this.tickMs = Number.isFinite(tick) && tick >= 1000 ? tick : DEFAULT_TICK_MS;
    const interval = Number(configService.get<string>('AUTOMATION_SEND_INTERVAL_MS'));
    this.sendIntervalMs = Number.isFinite(interval) && interval >= 0 ? interval : DEFAULT_SEND_INTERVAL_MS;
  }

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(
        'automatisations-emails',
        { every: this.tickMs },
        { name: 'tour', data: {}, opts: { removeOnComplete: 20, removeOnFail: 50 } },
      );
    } catch (error) {
      this.logger.error(`Planification des e-mails automatiques impossible : ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private storefrontUrl(): string {
    return this.configService.get<string>('STOREFRONT_URL', 'http://localhost:3001').replace(/\/+$/, '');
  }

  private apiUrl(): string {
    return this.configService.get<string>('API_PUBLIC_URL', 'http://localhost:3000').replace(/\/+$/, '');
  }

  // ─────────────────────────────────────────────
  // Gestion (vendeur et admin)
  // ─────────────────────────────────────────────

  /** Adresse de l'administrateur connecté (son jeton ne la contient pas). */
  async adminEmail(adminId: string): Promise<string> {
    const admin = await this.prisma.admin.findUnique({ where: { id: adminId }, select: { email: true } });
    if (!admin) throw new NotFoundException('Compte administrateur introuvable.');
    return admin.email;
  }

  async storeOfSeller(sellerId: string) {
    return this.prisma.store.findUnique({ where: { sellerId }, select: { id: true, name: true, slug: true } });
  }

  /** Envois, échecs et envois évités de chaque automatisation, avec la date du dernier envoi. */
  private async counts(ids: string[]) {
    const result = new Map<string, { sent: number; failed: number; skipped: number; lastSentAt: Date | null }>();
    if (ids.length === 0) return result;
    const [byStatus, last] = await Promise.all([
      this.prisma.emailAutomationDelivery.groupBy({ by: ['automationId', 'status'], where: { automationId: { in: ids } }, _count: { _all: true } }),
      this.prisma.emailAutomationDelivery.groupBy({ by: ['automationId'], where: { automationId: { in: ids }, status: 'sent' }, _max: { updatedAt: true } }),
    ]);
    for (const id of ids) result.set(id, { sent: 0, failed: 0, skipped: 0, lastSentAt: null });
    for (const row of byStatus) result.get(row.automationId)![row.status] = row._count._all;
    for (const row of last) result.get(row.automationId)!.lastSentAt = row._max.updatedAt;
    return result;
  }

  private view(
    a: EmailAutomation & { product: { id: string; name: string } | null },
    counts: { sent: number; failed: number; skipped: number; lastSentAt: Date | null } | undefined,
  ) {
    return {
      id: a.id,
      trigger: a.trigger,
      productId: a.productId,
      productName: a.product?.name ?? null,
      delayHours: a.delayHours,
      subject: a.subject,
      message: a.message,
      buttonLabel: a.buttonLabel,
      isActive: a.isActive,
      disabledByAdmin: a.disabledByAdmin,
      state: a.disabledByAdmin ? 'removed' : a.isActive ? 'active' : 'paused',
      sent: counts?.sent ?? 0,
      failed: counts?.failed ?? 0,
      skipped: counts?.skipped ?? 0,
      lastSentAt: counts?.lastSentAt ?? null,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    };
  }

  async list(storeId: string | null) {
    const [automations, products, unsubscribed] = await Promise.all([
      this.prisma.emailAutomation.findMany({
        where: { storeId },
        orderBy: { createdAt: 'desc' },
        include: { product: { select: { id: true, name: true } } },
      }),
      this.prisma.product.findMany({ where: { storeId }, orderBy: { name: 'asc' }, select: { id: true, name: true }, take: 500 }),
      this.prisma.emailUnsubscribe.count(),
    ]);
    const counts = await this.counts(automations.map((a) => a.id));
    return {
      automations: automations.map((a) => this.view(a, counts.get(a.id))),
      products,
      limit: MAX_AUTOMATIONS_PER_OWNER,
      unsubscribed,
    };
  }

  /** Données vérifiées et nettoyées : délai dans les bornes du déclencheur, produit du même propriétaire. */
  private async checkedData(storeId: string | null, trigger: AutomationTrigger, dto: UpdateAutomationDto, isCreation: boolean) {
    const data: Prisma.EmailAutomationUncheckedUpdateInput = {};
    if (dto.delayHours !== undefined) {
      const { min, max } = DELAY_LIMITS[trigger];
      if (dto.delayHours < min || dto.delayHours > max) {
        throw new BadRequestException(
          trigger === 'abandoned'
            ? 'La relance part au plus tôt 1 heure et au plus tard 7 jours après la commande.'
            : 'L’e-mail part au plus tard 30 jours après l’achat.',
        );
      }
      data.delayHours = dto.delayHours;
    } else if (isCreation) {
      throw new BadRequestException('Indiquez combien de temps attendre avant d’envoyer l’e-mail.');
    }
    if (dto.subject !== undefined) {
      const subject = cleanText(dto.subject, false).slice(0, SUBJECT_MAX);
      if (subject.length < 3) throw new BadRequestException('L’objet compte au moins 3 caractères.');
      data.subject = subject;
    } else if (isCreation) {
      throw new BadRequestException('Écrivez l’objet de l’e-mail.');
    }
    if (dto.message !== undefined) {
      const message = cleanText(dto.message, true).slice(0, MESSAGE_MAX);
      if (message.length < 10) throw new BadRequestException('Le message compte au moins 10 caractères.');
      data.message = message;
    } else if (isCreation) {
      throw new BadRequestException('Écrivez le message de l’e-mail.');
    }
    if (dto.buttonLabel !== undefined) {
      data.buttonLabel = dto.buttonLabel === null ? null : cleanText(dto.buttonLabel, false).slice(0, BUTTON_MAX) || null;
    }
    if (dto.productId !== undefined) {
      if (dto.productId !== null) {
        const product = await this.prisma.product.findFirst({ where: { id: dto.productId, storeId }, select: { id: true } });
        if (!product) throw new BadRequestException(NO_OWNER_PRODUCT);
      }
      data.productId = dto.productId;
    }
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    return data;
  }

  async create(storeId: string | null, dto: CreateAutomationDto) {
    const count = await this.prisma.emailAutomation.count({ where: { storeId } });
    if (count >= MAX_AUTOMATIONS_PER_OWNER) {
      throw new ConflictException(`Vous avez déjà ${MAX_AUTOMATIONS_PER_OWNER} automatisations : supprimez-en une avant d’en créer une autre.`);
    }
    const data = await this.checkedData(storeId, dto.trigger, dto, true);
    const created = await this.prisma.emailAutomation.create({
      data: { ...(data as Prisma.EmailAutomationUncheckedCreateInput), storeId, trigger: dto.trigger },
      include: { product: { select: { id: true, name: true } } },
    });
    return this.view(created, undefined);
  }

  private async owned(storeId: string | null, id: string) {
    const automation = await this.prisma.emailAutomation.findFirst({ where: { id, storeId } });
    if (!automation) throw new NotFoundException('Automatisation introuvable.');
    return automation;
  }

  async update(storeId: string | null, id: string, dto: UpdateAutomationDto) {
    const existing = await this.owned(storeId, id);
    if (existing.disabledByAdmin && dto.isActive === true) {
      throw new ConflictException('Cet e-mail automatique a été retiré par BlackStore : il ne peut pas être réactivé. Écrivez-nous si besoin.');
    }
    const data = await this.checkedData(storeId, existing.trigger, dto, false);
    const updated = await this.prisma.emailAutomation.update({
      where: { id },
      data,
      include: { product: { select: { id: true, name: true } } },
    });
    const counts = await this.counts([id]);
    return this.view(updated, counts.get(id));
  }

  async remove(storeId: string | null, id: string) {
    await this.owned(storeId, id);
    await this.prisma.emailAutomation.delete({ where: { id } });
    return { deleted: true };
  }

  /** Administration : les 200 automatisations de vendeurs les plus récentes, pour retirer un contenu abusif. */
  async listSellers() {
    const automations = await this.prisma.emailAutomation.findMany({
      where: { storeId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { product: { select: { id: true, name: true } }, store: { select: { name: true, slug: true } } },
    });
    const counts = await this.counts(automations.map((a) => a.id));
    return automations.map((a) => ({ ...this.view(a, counts.get(a.id)), store: a.store }));
  }

  async moderate(id: string, disabledByAdmin: boolean) {
    const automation = await this.prisma.emailAutomation.findFirst({ where: { id, storeId: { not: null } } });
    if (!automation) throw new NotFoundException('Automatisation introuvable.');
    const updated = await this.prisma.emailAutomation.update({
      where: { id },
      data: { disabledByAdmin },
      include: { product: { select: { id: true, name: true } } },
    });
    this.logger.log(`Automatisation ${id} ${disabledByAdmin ? 'retirée' : 'rétablie'} par l'administration`);
    const counts = await this.counts([id]);
    return this.view(updated, counts.get(id));
  }

  /**
   * « M'envoyer un essai » : l'e-mail tel que les clients le recevront, avec un prénom d'exemple et le
   * produit choisi (ou un produit de la boutique), envoyé à l'adresse du compte connecté.
   */
  async sendTest(storeId: string | null, id: string, to: string, account: string) {
    const automation = await this.prisma.emailAutomation.findFirst({
      where: { id, storeId },
      include: { store: { select: { name: true, slug: true } } },
    });
    if (!automation) throw new NotFoundException('Automatisation introuvable.');
    const now = Date.now();
    const recent = (this.testSends.get(account) ?? []).filter((time) => now - time < HOUR);
    if (recent.length >= TEST_SENDS_PER_HOUR) {
      throw new HttpException(`Vous avez déjà envoyé ${TEST_SENDS_PER_HOUR} essais en une heure : réessayez un peu plus tard.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const product =
      (automation.productId &&
        (await this.prisma.product.findUnique({ where: { id: automation.productId }, select: { id: true, name: true, slug: true } }))) ||
      (await this.prisma.product.findFirst({
        where: { storeId, ...PUBLIC_PRODUCT_WHERE },
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true, slug: true },
      })) || { id: '', name: 'Votre produit', slug: '' };
    recent.push(now);
    this.testSends.set(account, recent);
    const ok = await this.emailService.sendAutomation(to, {
      ...this.content(automation, 'Awa', product),
      unsubscribeUrl: null,
      oneClickUnsubscribeUrl: null,
      test: true,
    });
    if (!ok) {
      throw new ServiceUnavailableException('L’e-mail d’essai n’a pas pu partir : réessayez dans quelques minutes.');
    }
    return { sentTo: maskEmail(to) };
  }

  // ─────────────────────────────────────────────
  // Envoi (tour régulier de la file d'attente)
  // ─────────────────────────────────────────────

  /** Contenu d'un e-mail : textes du vendeur complétés, bouton et raison de l'envoi. */
  private content(automation: AutomationWithOwner, client: string, product: { name: string; slug: string }) {
    const store = automation.store;
    const values = { client, produit: product.name, boutique: store?.name ?? 'BlackStore' };
    const base = this.storefrontUrl();
    const source = `utm_source=${AUTOMATION_UTM_SOURCE}`;
    const abandoned = automation.trigger === 'abandoned';
    const url = abandoned && product.slug
      ? `${base}/acheter/${encodeURIComponent(product.slug)}?${source}`
      : store
        ? `${base}/boutique/${encodeURIComponent(store.slug)}?${source}`
        : `${base}/?${source}`;
    const defaultLabel = abandoned ? 'Finaliser ma commande' : store ? 'Voir la boutique' : 'Découvrir BlackStore';
    const label = automation.buttonLabel ? fillPlaceholders(automation.buttonLabel, values).slice(0, 60) : defaultLabel;
    const where = store ? `chez ${store.name} sur BlackStore` : 'sur BlackStore';
    return {
      senderName: store?.name ?? null,
      subject: fillPlaceholders(automation.subject, values).slice(0, 200),
      message: fillPlaceholders(automation.message, values),
      button: { label, url },
      reason: abandoned
        ? `Vous recevez cet e-mail parce que vous avez commencé une commande ${where}.`
        : `Vous recevez cet e-mail parce que vous avez commandé ${where}. Vos fichiers restent disponibles dans votre espace client : ${base}/mon-espace.`,
    };
  }

  /**
   * Commandes arrivées à échéance pour une automatisation : payées (après un achat) ou restées sans paiement
   * (relance), passées après sa création, contenant un de ses produits, et pas encore traitées (sauf envoi
   * refusé à retenter). Une commande n'est plus traitée 7 jours après l'heure prévue.
   */
  private async dueOrders(automation: AutomationWithOwner, take: number, now: number): Promise<DueOrder[]> {
    const dueBefore = new Date(now - automation.delayHours * HOUR);
    const windowStart = new Date(Math.max(automation.createdAt.getTime(), dueBefore.getTime() - CATCH_UP_HOURS * HOUR));
    if (windowStart > dueBefore) return [];
    const itemFilter: Prisma.OrderItemWhereInput = {
      product: { storeId: automation.storeId, ...(automation.productId ? { id: automation.productId } : {}) },
    };
    const purchase = automation.trigger === 'purchase';
    const period = { lte: dueBefore, gte: windowStart };
    return this.prisma.order.findMany({
      where: {
        ...(purchase ? { status: 'paid', paidAt: period } : { status: { in: ['pending', 'failed'] }, createdAt: period }),
        items: { some: itemFilter },
        automationDeliveries: {
          none: {
            automationId: automation.id,
            OR: [{ status: { not: 'failed' } }, { attempts: { gte: MAX_ATTEMPTS } }, { updatedAt: { gt: new Date(now - RETRY_AFTER_MS) } }],
          },
        },
      },
      select: {
        id: true,
        buyerName: true,
        buyerEmail: true,
        createdAt: true,
        items: { where: itemFilter, orderBy: { createdAt: 'asc' }, take: 1, select: { product: { select: { id: true, name: true, slug: true } } } },
      },
      orderBy: purchase ? { paidAt: 'asc' } : { createdAt: 'asc' },
      take,
    });
  }

  /**
   * Relance inutile : l'acheteur a payé ce produit (avant ou après), ou a recommencé une commande depuis
   * (c'est elle qui sera relancée si elle reste sans paiement).
   */
  private async abandonedSettled(automation: AutomationWithOwner, order: DueOrder, email: string, productId: string) {
    const other = await this.prisma.order.findFirst({
      where: {
        id: { not: order.id },
        buyerEmail: { equals: email, mode: 'insensitive' },
        OR: [{ status: 'paid' }, { createdAt: { gt: order.createdAt } }],
        items: { some: { product: { storeId: automation.storeId, ...(automation.productId ? { id: automation.productId } : {}) } } },
      },
      select: { id: true },
    });
    if (other) return true;
    const visible = await this.prisma.product.count({ where: { id: productId, ...PUBLIC_PRODUCT_WHERE } });
    return visible === 0;
  }

  /** Une fois par 24 h par automatisation, et 3 e-mails automatiques par 24 h et par boutique, au plus. */
  private async tooManyRecent(automation: AutomationWithOwner, email: string, now: number) {
    const [same, store] = await Promise.all([
      this.prisma.emailAutomationDelivery.count({
        where: { automationId: automation.id, email, status: 'sent', updatedAt: { gt: new Date(now - SAME_AUTOMATION_GAP_HOURS * HOUR) } },
      }),
      this.prisma.emailAutomationDelivery.count({
        where: { automation: { storeId: automation.storeId }, email, status: 'sent', updatedAt: { gt: new Date(now - 24 * HOUR) } },
      }),
    ]);
    return same > 0 || store >= MAX_PER_ADDRESS_PER_DAY;
  }

  /**
   * Traite une commande : la réserve (ligne d'envoi, jamais deux fois), puis envoie ou note pourquoi rien
   * n'est parti. Retourne null si un autre tour l'a déjà prise.
   */
  private async deliver(automation: AutomationWithOwner, order: DueOrder, now: number): Promise<Outcome | null> {
    const email = order.buyerEmail.trim().toLowerCase().slice(0, 150);
    const product = order.items[0]?.product;
    let skip = !product || !EMAIL_PATTERN.test(email);
    if (!skip) skip = !!(await this.prisma.emailUnsubscribe.findUnique({ where: { email } }));
    if (!skip && automation.trigger === 'abandoned') skip = await this.abandonedSettled(automation, order, email, product!.id);
    if (!skip) skip = await this.tooManyRecent(automation, email, now);

    const key = { automationId_orderId: { automationId: automation.id, orderId: order.id } };
    const previous = await this.prisma.emailAutomationDelivery.findUnique({ where: key });
    let deliveryId: string;
    if (previous) {
      // Nouvel essai d'un envoi refusé : réservé seulement s'il n'a pas bougé entre-temps.
      const claimed = await this.prisma.emailAutomationDelivery.updateMany({
        where: { id: previous.id, status: 'failed', attempts: previous.attempts },
        data: { attempts: { increment: 1 }, status: skip ? 'skipped' : 'failed' },
      });
      if (claimed.count === 0) return null;
      deliveryId = previous.id;
    } else {
      try {
        deliveryId = (
          await this.prisma.emailAutomationDelivery.create({
            data: { automationId: automation.id, orderId: order.id, email, status: skip ? 'skipped' : 'failed' },
          })
        ).id;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
        throw error;
      }
    }
    if (skip) return 'skipped';

    const token = unsubscribeToken(this.unsubscribeKey, email);
    const ok = await this.emailService.sendAutomation(email, {
      ...this.content(automation, firstName(order.buyerName), product!),
      unsubscribeUrl: `${this.storefrontUrl()}/desabonnement?jeton=${token}`,
      oneClickUnsubscribeUrl: `${this.apiUrl()}/announcements/unsubscribe?jeton=${token}`,
    });
    if (ok) {
      await this.prisma.emailAutomationDelivery.update({ where: { id: deliveryId }, data: { status: 'sent' } });
    }
    return ok ? 'sent' : 'failed';
  }

  /**
   * Un tour : toutes les automatisations actives (boutiques de vendeurs validés et BlackStore), au plus
   * 300 e-mails. Si le serveur d'e-mail refuse un envoi, le tour s'arrête : la suite sera retentée.
   */
  async runDue(): Promise<Record<Outcome, number>> {
    const totals: Record<Outcome, number> = { sent: 0, failed: 0, skipped: 0 };
    const automations = await this.prisma.emailAutomation.findMany({
      where: { isActive: true, disabledByAdmin: false, OR: [{ storeId: null }, { store: { seller: { status: 'approved' } } }] },
      include: { store: { select: { name: true, slug: true } } },
      orderBy: { createdAt: 'asc' },
    });
    let budget = MAX_SENDS_PER_TICK;
    let lastSend = 0;
    tour: for (const automation of automations) {
      if (budget <= 0) break;
      const now = Date.now();
      for (const order of await this.dueOrders(automation, budget, now)) {
        if (budget <= 0) break tour;
        const pause = lastSend + this.sendIntervalMs - Date.now();
        if (pause > 0) await wait(pause);
        const outcome = await this.deliver(automation, order, Date.now());
        if (!outcome) continue;
        totals[outcome]++;
        if (outcome !== 'skipped') {
          budget--;
          lastSend = Date.now();
        }
        if (outcome === 'failed') break tour;
      }
    }
    if (totals.sent + totals.failed + totals.skipped > 0) {
      this.logger.log(`E-mails automatiques : ${totals.sent} envoyé(s), ${totals.failed} refusé(s), ${totals.skipped} évité(s)`);
    }
    return totals;
  }
}
