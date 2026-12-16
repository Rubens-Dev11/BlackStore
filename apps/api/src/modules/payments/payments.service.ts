import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PaymentAttempt, PaymentMethod, Prisma } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '@/prisma';
import { EmailService } from '../email/email.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { WalletService } from '../wallet/wallet.service';
import { PayoutsService } from '../payouts/payouts.service';
import { pdfPasswordFor } from '../downloads/pdf-protection';
import { thankYouOf } from '../products/thank-you';
import { SaspayClient, SaspayError, VerifiedTransaction } from './saspay.client';
import { checkWebhookSignature, decimalOrNull, networkToMethod, sameAmount, SASPAY_MIN_AMOUNT, toSaspayAmount } from './saspay-rules';

export const PAYMENTS_QUEUE = 'payments';

/** Une page de paiement encore ouverte est redonnée telle quelle pendant 20 minutes (double clic, retour arrière). */
const REUSE_MS = 20 * 60_000;
/** Durée de vie demandée à SasPay pour une page de paiement (même durée que la réservation d'un code promo). */
const SESSION_TTL_MS = 30 * 60_000;
/** Au-delà, une session jamais payée n'est plus suivie. */
const FOLLOW_UP_MS = 26 * 3600_000;
/** Page « en attente » : au plus une vérification auprès de SasPay toutes les 5 secondes par commande. */
const PAGE_CHECK_MS = 5_000;
/** Après un 429 de SasPay (300 appels par minute), le suivi automatique fait une pause. */
const COOLDOWN_MS = 60_000;
/** Sessions vérifiées au plus par tour de suivi. */
const SWEEP_LIMIT = 25;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class PaymentsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly sweepMs: number;
  private readonly checkMs: number;
  private cooldownUntil = 0;
  private lastWebhook: { at: Date; event: string } | null = null;
  /** Une seule vérification à la fois par session, une seule ouverture à la fois par commande. */
  private readonly checking = new Map<string, Promise<PaymentAttempt | null>>();
  private readonly opening = new Map<string, Promise<{ paymentUrl: string; paymentToken: string }>>();

  constructor(
    @InjectQueue(PAYMENTS_QUEUE) private readonly queue: Queue,
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
    private readonly walletService: WalletService,
    private readonly integrationsService: IntegrationsService,
    private readonly saspay: SaspayClient,
    private readonly payouts: PayoutsService,
  ) {
    const sweep = Number(configService.get<string>('SASPAY_SWEEP_MS'));
    this.sweepMs = Number.isFinite(sweep) && sweep >= 200 ? sweep : 30_000;
    const check = Number(configService.get<string>('SASPAY_CHECK_MS'));
    this.checkMs = Number.isFinite(check) && check >= 200 ? check : 30_000;
  }

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(
        'suivi-paiements',
        { every: this.sweepMs },
        { name: 'tour', data: {}, opts: { removeOnComplete: 20, removeOnFail: 50 } },
      );
    } catch (error) {
      this.logger.error(`Planification du suivi des paiements impossible : ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private storefrontUrl(): string {
    return this.configService.get<string>('STOREFRONT_URL', 'http://localhost:3001').replace(/\/+$/, '');
  }

  private apiUrl(): string {
    return this.configService.get<string>('API_PUBLIC_URL', 'http://localhost:3000').replace(/\/+$/, '');
  }

  // ─────────────────────────────────────────────
  // Ouverture de la page de paiement
  // ─────────────────────────────────────────────

  async initiatePayment(orderId: unknown): Promise<{ paymentUrl: string; paymentToken: string }> {
    if (typeof orderId !== 'string' || !UUID_RE.test(orderId)) {
      throw new BadRequestException('Requête invalide : identifiant de commande manquant ou mal formé.');
    }
    const running = this.opening.get(orderId);
    if (running) return running;
    const task = this.openSession(orderId).finally(() => this.opening.delete(orderId));
    this.opening.set(orderId, task);
    return task;
  }

  private async openSession(orderId: string): Promise<{ paymentUrl: string; paymentToken: string }> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, orderNumber: true, status: true, totalAmount: true, buyerName: true, buyerEmail: true },
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    if (order.status === 'paid') throw new ConflictException('Cette commande est déjà payée.');
    if (order.status !== 'pending') throw new ConflictException('Seules les commandes en attente peuvent être payées');
    if (order.totalAmount <= 0) throw new ConflictException('Cette commande est gratuite : aucun paiement à faire.');
    if (!this.saspay.configured) {
      throw new ServiceUnavailableException("Le paiement en ligne n'est pas encore disponible. Réessayez plus tard ou écrivez-nous depuis la page Contact.");
    }
    // Produit mis en vente avant que le minimum de SasPay soit connu : refus clair plutôt qu'une erreur du prestataire.
    if (order.totalAmount < SASPAY_MIN_AMOUNT) {
      throw new BadRequestException(
        `Le paiement en ligne commence à ${SASPAY_MIN_AMOUNT} FCFA et cette commande fait ${order.totalAmount} FCFA : ajoutez un autre produit à votre panier, ou écrivez-nous depuis la page Contact.`,
      );
    }

    // Page encore ouverte et récente : la même (jamais deux pages payables pour une commande).
    const open = await this.prisma.paymentAttempt.findMany({ where: { orderId, status: 'pending' }, orderBy: { createdAt: 'desc' } });
    const now = Date.now();
    const recent = open.find(
      (a) => a.amount === order.totalAmount && now - a.createdAt.getTime() < REUSE_MS && (!a.expiresAt || a.expiresAt.getTime() > now + 2 * 60_000),
    );
    if (recent) return { paymentUrl: recent.checkoutUrl, paymentToken: recent.sessionId };

    // Les plus anciennes : payées entre-temps ? Sinon annulées chez SasPay avant d'en ouvrir une nouvelle.
    for (const attempt of open) {
      const checked = await this.checkAttempt(attempt.id);
      if (checked?.status === 'pending') await this.cancelAttempt(checked);
    }
    const fresh = await this.prisma.order.findUnique({ where: { id: orderId }, select: { status: true } });
    if (fresh?.status === 'paid') throw new ConflictException('Cette commande est déjà payée.');
    if (await this.prisma.paymentAttempt.count({ where: { orderId, status: 'pending' } })) {
      throw new ServiceUnavailableException('Une page de paiement est encore ouverte pour cette commande. Réessayez dans une minute.');
    }

    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    let session;
    try {
      session = await this.saspay.createCheckoutSession({
        amount: toSaspayAmount(order.totalAmount),
        currency: 'XAF',
        country: 'CM',
        description: `Commande BlackStore ${order.orderNumber}`,
        customer_email: order.buyerEmail,
        customer_name: order.buyerName,
        return_url: `${this.storefrontUrl()}/commande/succes`,
        metadata: { order_id: order.id, order_number: order.orderNumber },
        expires_at: expiresAt.toISOString(),
      });
    } catch (error) {
      throw this.openingError(error, order.orderNumber);
    }

    if (!session?.id || typeof session.checkout_url !== 'string' || !/^https?:\/\//.test(session.checkout_url)) {
      this.logger.error(`SasPay : session sans identifiant ni adresse de paiement (commande ${order.orderNumber})`);
      throw new ServiceUnavailableException('Service de paiement temporairement indisponible');
    }
    if (!sameAmount(session.amount, order.totalAmount) || (session.currency && session.currency !== 'XAF')) {
      this.logger.error(`SasPay : montant inattendu ${session.amount} ${session.currency} pour la commande ${order.orderNumber} (${order.totalAmount} XAF) — session annulée`);
      await this.saspay.cancelSession(session.id).catch(() => undefined);
      throw new ServiceUnavailableException('Service de paiement temporairement indisponible');
    }

    await this.prisma.paymentAttempt.create({
      data: {
        orderId: order.id,
        sessionId: String(session.id).slice(0, 64),
        checkoutUrl: session.checkout_url,
        amount: order.totalAmount,
        currency: 'XAF',
        expiresAt: session.expires_at ? new Date(session.expires_at) : expiresAt,
      },
    });
    this.logger.log(`Page de paiement SasPay ouverte pour la commande ${order.orderNumber} (session ${session.id})`);
    return { paymentUrl: session.checkout_url, paymentToken: session.id };
  }

  /** Erreur d'ouverture traduite pour l'acheteur ; le détail (sans secret) va dans le journal. */
  private openingError(error: unknown, orderNumber: string): Error {
    if (!(error instanceof SaspayError)) {
      this.logger.error(`Ouverture du paiement (commande ${orderNumber}) : ${error instanceof Error ? error.message : String(error)}`);
      return new ServiceUnavailableException('Service de paiement temporairement indisponible');
    }
    this.noteError(error, `ouverture du paiement de la commande ${orderNumber}`);
    if (error.status === 429) return new ServiceUnavailableException('Beaucoup de paiements en ce moment : réessayez dans une minute.');
    // Montant refusé par SasPay (son minimum a pu changer) : le dire à l'acheteur plutôt qu'une « indisponibilité ».
    const minimum = error.status === 400 ? /minimum[^0-9]{0,20}(\d[\d\s]*)/i.exec(error.message) : null;
    if (minimum) {
      const amount = minimum[1].replace(/\s/g, '');
      this.logger.error(`SasPay demande désormais au moins ${amount} XAF : mettre à jour SASPAY_MIN_AMOUNT`);
      return new BadRequestException(`Le paiement en ligne commence à ${amount} FCFA : ajoutez un autre produit à votre panier, ou écrivez-nous depuis la page Contact.`);
    }
    return new ServiceUnavailableException('Service de paiement temporairement indisponible');
  }

  /** Journal d'une erreur SasPay : code HTTP et code d'erreur seulement. Un 429 met le suivi en pause. */
  private noteError(error: unknown, context: string): void {
    if (!(error instanceof SaspayError)) {
      this.logger.error(`SasPay (${context}) : ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (error.status === 429) {
      this.cooldownUntil = Date.now() + COOLDOWN_MS;
      this.logger.warn(`SasPay limite les appels (429) pendant ${context} : pause d'une minute`);
      return;
    }
    const hint =
      error.status === 401 ? ' — clé absente, invalide ou expirée'
        : error.status === 403 ? ' — compte suspendu, clé sans droit d’encaissement (PAYIN) ou ressource d’un autre compte'
          : '';
    const level = error.status === 401 || error.status === 403 || error.status === 0 ? 'error' : 'warn';
    this.logger[level](`SasPay ${error.status || 'sans réponse'} ${error.code} pendant ${context}${hint}${error.message ? ` : ${error.message}` : ''}`);
  }

  private async cancelAttempt(attempt: PaymentAttempt): Promise<void> {
    try {
      await this.saspay.cancelSession(attempt.sessionId);
      await this.prisma.paymentAttempt.updateMany({ where: { id: attempt.id, status: 'pending' }, data: { status: 'cancelled' } });
    } catch (error) {
      // 409 : la session n'est plus en attente (payée ou expirée entre-temps) — la vérifier.
      if (error instanceof SaspayError && error.status === 409) await this.checkAttempt(attempt.id, true);
      else this.noteError(error, `annulation de la session ${attempt.sessionId}`);
    }
  }

  // ─────────────────────────────────────────────
  // Vérification (seul SUCCESS de /verify/ livre)
  // ─────────────────────────────────────────────

  /** Vérifie une session encore en attente auprès de SasPay ; renvoie son état à jour. */
  async checkAttempt(attemptId: string, force = false): Promise<PaymentAttempt | null> {
    const running = this.checking.get(attemptId);
    if (running) return running;
    const task = this.runCheck(attemptId, force).finally(() => this.checking.delete(attemptId));
    this.checking.set(attemptId, task);
    return task;
  }

  private async runCheck(attemptId: string, force: boolean): Promise<PaymentAttempt | null> {
    const attempt = await this.prisma.paymentAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.status !== 'pending') return attempt;
    if (!this.saspay.configured || (!force && Date.now() < this.cooldownUntil)) return attempt;
    await this.prisma.paymentAttempt.update({ where: { id: attempt.id }, data: { checks: { increment: 1 }, lastCheckedAt: new Date() } });

    let session;
    try {
      session = await this.saspay.sessionStatus(attempt.sessionId);
    } catch (error) {
      this.noteError(error, `suivi de la session ${attempt.sessionId}`);
      if (error instanceof SaspayError && error.status === 404) return this.closeAttempt(attempt, 'failed', 'session introuvable chez SasPay');
      return this.prisma.paymentAttempt.findUnique({ where: { id: attempt.id } });
    }

    const transactionId = typeof session.transaction_id === 'string' && session.transaction_id ? session.transaction_id : null;
    if (transactionId) {
      let transaction: VerifiedTransaction;
      try {
        transaction = await this.saspay.verifyPayment(transactionId);
      } catch (error) {
        this.noteError(error, `vérification du paiement ${transactionId}`);
        return this.prisma.paymentAttempt.findUnique({ where: { id: attempt.id } });
      }
      if (String(transaction.status ?? '').toUpperCase() === 'SUCCESS') return this.markPaid(attempt, { ...transaction, id: transaction.id || transactionId });
      // FAILED : le client peut réessayer sur la même page tant qu'elle est ouverte.
    }

    const sessionStatus = String(session.status ?? '').toUpperCase();
    if (sessionStatus === 'EXPIRED') return this.closeAttempt(attempt, 'expired', 'page de paiement expirée');
    if (sessionStatus === 'CANCELLED') return this.closeAttempt(attempt, 'cancelled', 'page de paiement annulée');
    if (Date.now() - attempt.createdAt.getTime() > FOLLOW_UP_MS) return this.closeAttempt(attempt, 'expired', 'suivi arrêté après 26 heures');
    return this.prisma.paymentAttempt.findUnique({ where: { id: attempt.id } });
  }

  /** Session close sans paiement ; la commande échoue si plus aucune page n'est ouverte. */
  private async closeAttempt(attempt: PaymentAttempt, status: 'failed' | 'expired' | 'cancelled', why: string): Promise<PaymentAttempt | null> {
    await this.prisma.paymentAttempt.updateMany({ where: { id: attempt.id, status: 'pending' }, data: { status } });
    const stillOpen = await this.prisma.paymentAttempt.count({ where: { orderId: attempt.orderId, status: 'pending' } });
    if (!stillOpen) {
      const failed = await this.prisma.order.updateMany({ where: { id: attempt.orderId, status: 'pending' }, data: { status: 'failed' } });
      if (failed.count) this.logger.log(`Commande ${attempt.orderId} non payée (${why})`);
    }
    return this.prisma.paymentAttempt.findUnique({ where: { id: attempt.id } });
  }

  private async markPaid(attempt: PaymentAttempt, transaction: VerifiedTransaction): Promise<PaymentAttempt | null> {
    const currency = typeof transaction.currency === 'string' ? transaction.currency.slice(0, 3).toUpperCase() : null;
    // Même devise : le montant demandé doit être exactement celui de la commande (sinon rien n'est livré).
    if (currency === 'XAF' && transaction.requested_amount !== undefined && !sameAmount(transaction.requested_amount, attempt.amount)) {
      this.logger.error(`SasPay : paiement ${transaction.id} de ${transaction.requested_amount} XAF pour une session de ${attempt.amount} XAF — non livré, à examiner`);
      return this.closeAttempt(attempt, 'failed', 'montant payé différent');
    }
    const network = await this.saspay.networkCode(transaction.network);
    let claimed;
    try {
      claimed = await this.prisma.paymentAttempt.updateMany({
        where: { id: attempt.id, status: 'pending' },
        data: {
          status: 'paid',
          transactionId: String(transaction.id).slice(0, 64),
          transactionReference: transaction.reference ? String(transaction.reference).slice(0, 100) : null,
          paidCurrency: currency,
          chargedAmount: decimalOrNull(transaction.debited_amount),
          netAmount: decimalOrNull(transaction.net_amount),
          network,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        this.logger.error(`SasPay : le paiement ${transaction.id} est déjà rattaché à une autre session — session ${attempt.sessionId} non livrée`);
        return this.prisma.paymentAttempt.findUnique({ where: { id: attempt.id } });
      }
      throw error;
    }
    if (claimed.count === 0) return this.prisma.paymentAttempt.findUnique({ where: { id: attempt.id } });

    const delivered = await this.confirmPayment(attempt.orderId, {
      reference: transaction.reference ? String(transaction.reference).slice(0, 255) : attempt.sessionId,
      method: networkToMethod(network),
    });
    if (!delivered) {
      await this.prisma.paymentAttempt.update({ where: { id: attempt.id }, data: { status: 'duplicate' } });
      this.logger.error(`Paiement en double : commande ${attempt.orderId} déjà payée, session ${attempt.sessionId} (référence ${transaction.reference ?? transaction.id}) à rembourser depuis le tableau de bord SasPay`);
    }
    return this.prisma.paymentAttempt.findUnique({ where: { id: attempt.id } });
  }

  /**
   * Commande payée : vendeurs crédités, liens de téléchargement, e-mails, outils des boutiques.
   * Une seule fois : la commande ne passe à « payée » que depuis « en attente » ou « non payée »
   * (paiement arrivé après l'expiration de la page). Renvoie false si elle l'était déjà.
   */
  async confirmPayment(orderId: string, payment: { reference?: string | null; method?: PaymentMethod | null } = {}): Promise<boolean> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: { items: { include: { product: true } } } });
    if (!order) return false;
    const sales = await this.prisma.$transaction(async (prisma: Prisma.TransactionClient) => {
      const claimed = await prisma.order.updateMany({
        where: { id: order.id, status: { in: ['pending', 'failed'] } },
        data: {
          status: 'paid',
          paidAt: new Date(),
          ...(payment.reference ? { paymentReference: payment.reference } : {}),
          ...(payment.method ? { paymentMethod: payment.method } : {}),
        },
      });
      if (claimed.count === 0) return null;
      const credited = await this.walletService.creditPaidOrder(prisma, order.id);

      for (const item of order.items) {
        const expiresAt = new Date();
        expiresAt.setHours(expiresAt.getHours() + (item.product.downloadExpiryHours || 72));
        await prisma.downloadToken.create({
          data: { token: uuidv4(), orderItemId: item.id, expiresAt, maxDownloads: item.product.maxDownloads || 3 },
        });
      }
      return credited;
    });
    if (sales === null) return false;

    // Les vendeurs sont prévenus de leurs ventes une fois le paiement enregistré.
    this.walletService.notifySales(sales).catch((err) => this.logger.error(`Avis de vente aux vendeurs (commande ${order.id})`, err));
    // Zapier, Make, Brevo… des boutiques concernées (sans attendre).
    void this.integrationsService.saleCompleted(order.id);

    const downloadTokens = await this.prisma.downloadToken.findMany({
      where: { orderItem: { orderId: order.id } },
      include: { orderItem: { include: { product: { include: { store: { select: { name: true } } } } } } },
    });
    try {
      await this.emailService.sendDownloadEmail(
        order.buyerEmail,
        order.buyerName,
        downloadTokens.map((t) => ({
          name: t.orderItem.product.name,
          token: t.token,
          expiresAt: t.expiresAt,
          maxDownloads: t.maxDownloads,
          pdfPassword: pdfPasswordFor(t.orderItem.product, order.orderNumber),
          thankYou: thankYouOf(t.orderItem.product),
        })),
      );
      await this.emailService.sendOrderConfirmation({
        buyerName: order.buyerName,
        buyerEmail: order.buyerEmail,
        orderNumber: order.orderNumber,
        items: downloadTokens.map((t) => ({
          productName: t.orderItem.product.name,
          token: t.token,
          expiresAt: t.expiresAt,
          maxDownloads: t.maxDownloads,
          pdfPassword: pdfPasswordFor(t.orderItem.product, order.orderNumber),
        })),
        totalAmount: Number(order.totalAmount),
        discount: order.promoCodeText ? { code: order.promoCodeText, amount: order.discountAmount } : null,
      });
    } catch (error) {
      // Le paiement est enregistré : les liens restent sur la page de confirmation et dans « Mes achats ».
      this.logger.error(`E-mails de la commande ${order.orderNumber} non envoyés : ${error instanceof Error ? error.message : String(error)}`);
    }
    this.logger.log(`Paiement confirmé pour la commande ${order.orderNumber}`);
    return true;
  }

  // ─────────────────────────────────────────────
  // Notifications SasPay (webhook) et suivi
  // ─────────────────────────────────────────────

  /**
   * Notification signée : seule sa signature (sur le corps brut) et son âge sont contrôlés ici ;
   * son contenu ne fait jamais foi, il déclenche une vérification auprès de SasPay.
   */
  async handleWebhook(rawBody: Buffer | undefined, headers: { signature?: string; timestamp?: string; event?: string }): Promise<void> {
    const secret = this.configService.get<string>('SASPAY_WEBHOOK_SECRET')?.trim();
    if (!secret) {
      this.logger.error('Notification SasPay refusée : SASPAY_WEBHOOK_SECRET absent');
      throw new ServiceUnavailableException('Notifications de paiement non configurées.');
    }
    const verdict = checkWebhookSignature(rawBody, headers.signature, headers.timestamp, secret);
    if (verdict !== 'ok') {
      this.logger.warn(`Notification SasPay refusée (${verdict === 'stale' ? 'trop ancienne' : verdict === 'missing' ? 'en-têtes absents' : 'signature invalide'})`);
      throw new UnauthorizedException('Notification refusée : signature invalide ou trop ancienne.');
    }
    let payload: { event?: unknown; data?: Record<string, unknown> };
    try {
      payload = JSON.parse((rawBody as Buffer).toString('utf8'));
    } catch {
      throw new BadRequestException('Requête invalide : le contenu envoyé est mal formé.');
    }
    const event = String(payload.event ?? headers.event ?? '').slice(0, 60);
    this.lastWebhook = { at: new Date(), event };
    if (event === 'transaction.success' || event === 'transaction.failed') {
      const data = payload.data;
      void (async () => {
        // Un envoi (retrait, remboursement) est revérifié par les envois ; un paiement réussi, rapproché de sa commande.
        if (await this.payouts.onTransactionEvent(data)) return;
        if (event === 'transaction.success') await this.reconcileTransaction(data);
      })().catch((error) => this.logger.error(`Notification SasPay ${event} : ${error instanceof Error ? error.message : String(error)}`));
    }
  }

  /** La notification ne nomme pas la session : on revérifie les pages ouvertes récentes, même montant d'abord. */
  private async reconcileTransaction(data: Record<string, unknown> | undefined): Promise<void> {
    const transactionId = typeof data?.id === 'string' ? data.id : null;
    if (!transactionId) return;
    if (await this.prisma.paymentAttempt.findUnique({ where: { transactionId }, select: { id: true } })) return;
    const candidates = await this.prisma.paymentAttempt.findMany({
      where: { status: 'pending', createdAt: { gt: new Date(Date.now() - 48 * 3600_000) } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const ordered = [...candidates.filter((c) => sameAmount(data?.amount, c.amount)), ...candidates.filter((c) => !sameAmount(data?.amount, c.amount))];
    for (const candidate of ordered.slice(0, 20)) {
      const checked = await this.checkAttempt(candidate.id, true);
      if (checked?.transactionId === transactionId) return;
    }
  }

  /** Tour de suivi : vérifie les pages ouvertes, plus souvent les récentes (secours si une notification se perd). */
  async runDue(): Promise<void> {
    if (!this.saspay.configured || Date.now() < this.cooldownUntil) return;
    const now = Date.now();
    const open = await this.prisma.paymentAttempt.findMany({
      where: { status: 'pending' },
      orderBy: [{ lastCheckedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
      take: 200,
    });
    const due = open.filter((a) => {
      const age = now - a.createdAt.getTime();
      const every = age < 15 * 60_000 ? this.checkMs : age < 2 * 3600_000 ? this.checkMs * 6 : this.checkMs * 30;
      const expired = a.expiresAt !== null && a.expiresAt.getTime() < now;
      return !a.lastCheckedAt || now - a.lastCheckedAt.getTime() >= every || (expired && now - a.lastCheckedAt.getTime() >= this.checkMs);
    });
    for (const attempt of due.slice(0, SWEEP_LIMIT)) {
      if (Date.now() < this.cooldownUntil) break;
      await this.checkAttempt(attempt.id);
    }
  }

  /** Page « en attente » ou « succès » de l'acheteur : vérification immédiate (limitée à une toutes les 5 s). */
  async refreshOrder(orderNumber: string, email: string): Promise<void> {
    if (!this.saspay.configured || typeof orderNumber !== 'string' || typeof email !== 'string') return;
    const order = await this.prisma.order.findFirst({
      where: { orderNumber, buyerEmail: { equals: email.trim(), mode: 'insensitive' }, status: 'pending' },
      select: { id: true },
    });
    if (!order) return;
    const open = await this.prisma.paymentAttempt.findMany({ where: { orderId: order.id, status: 'pending' }, orderBy: { createdAt: 'desc' }, take: 2 });
    for (const attempt of open) {
      if (attempt.lastCheckedAt && Date.now() - attempt.lastCheckedAt.getTime() < PAGE_CHECK_MS) continue;
      await this.checkAttempt(attempt.id);
    }
  }

  // ─────────────────────────────────────────────
  // État pour l'admin
  // ─────────────────────────────────────────────

  async adminStatus() {
    let credentials: 'ok' | 'refused' | 'unreachable' | 'not_configured' = 'not_configured';
    if (this.saspay.configured) {
      try {
        await this.saspay.checkCredentials();
        credentials = 'ok';
      } catch (error) {
        credentials = error instanceof SaspayError && (error.status === 401 || error.status === 403) ? 'refused' : 'unreachable';
        this.noteError(error, "vérification de la clé depuis l'admin");
      }
    }
    const since = new Date(Date.now() - 30 * 86400_000);
    const [grouped, duplicates] = await Promise.all([
      this.prisma.paymentAttempt.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.paymentAttempt.findMany({
        where: { status: 'duplicate' },
        orderBy: { updatedAt: 'desc' },
        take: 20,
        select: { sessionId: true, transactionReference: true, amount: true, updatedAt: true, order: { select: { orderNumber: true, buyerEmail: true } } },
      }),
    ]);
    const counts = Object.fromEntries(grouped.map((g) => [g.status, g._count._all]));
    return {
      provider: 'SasPay',
      configured: this.saspay.configured,
      keyMissing: this.saspay.keyMissing,
      mode: this.saspay.mode,
      problem: this.saspay.problem,
      credentials,
      webhookUrl: `${this.apiUrl()}/payments/saspay/webhook`,
      webhookEvents: ['transaction.success', 'transaction.failed'],
      webhookSecret: !!this.configService.get<string>('SASPAY_WEBHOOK_SECRET')?.trim(),
      lastWebhook: this.lastWebhook,
      last30Days: {
        opened: Object.values(counts).reduce((sum, n) => sum + n, 0),
        paid: counts.paid ?? 0,
        pending: counts.pending ?? 0,
        unpaid: (counts.expired ?? 0) + (counts.cancelled ?? 0) + (counts.failed ?? 0),
        duplicates: counts.duplicate ?? 0,
      },
      duplicates: duplicates.map((d) => ({
        orderNumber: d.order.orderNumber,
        buyerEmail: d.order.buyerEmail,
        amount: d.amount,
        sessionId: d.sessionId,
        reference: d.transactionReference,
        at: d.updatedAt,
      })),
    };
  }
}
