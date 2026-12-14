import { ConflictException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { MarketplaceSettings, Payout, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma';
import { EmailService } from '../email/email.service';
import { SaspayClient, SaspayError, VerifiedPayout } from '../payments/saspay.client';
import { toSaspayAmount } from '../payments/saspay-rules';
import {
  classifyInitError,
  FAILURES_BEFORE_PAUSE,
  fcfaOrNull,
  localMsisdn,
  MAX_SEND_ATTEMPTS,
  payoutSecurityDelayMs,
  PAYOUTS_QUEUE,
  planWithdrawal,
  sameName,
  SASPAY_PAYOUT_METHOD,
} from './payout-rules';
import { UpdatePayoutSettingsDto } from './dto/payout-settings.dto';

type Db = Prisma.TransactionClient | PrismaService;

const DAY_MS = 24 * 3600_000;
/** Envois vérifiés au plus par tour de suivi. */
const SWEEP_LIMIT = 25;
/** Après un 429 de SasPay, le suivi fait une pause. */
const COOLDOWN_MS = 60_000;
/**
 * Durée pendant laquelle une demande sans réponse est refaite avec la même clé d'idempotence. SasPay ne dit
 * pas combien de temps il garde les clés : au-delà, une nouvelle demande pourrait créer un second envoi.
 */
const SAME_KEY_RETRY_MS = 23 * 3600_000;
/** Écart maximal entre deux nouvelles demandes d'un envoi sans réponse. */
const MAX_RETRY_WAIT_MS = 30 * 60_000;
const OPERATOR_LABELS = { orange: 'Orange Money', mtn: 'MTN Mobile Money' } as const;
const fcfa = (amount: number) => `${amount.toLocaleString('fr-FR')} FCFA`;

/** Ce qu'il faut savoir d'un retrait pour décider de son envoi automatique. */
interface WithdrawalForPlan {
  sellerId: string;
  amount: number;
  phone: string;
  accountName: string;
  createdAt: Date;
}

/**
 * Envois d'argent par SasPay : retraits des vendeurs (automatiques ou en un clic) et remboursements des
 * clients. Règles de sûreté :
 * - un envoi = une ligne `payouts` dont l'id est la clé d'idempotence : redemander après une coupure ne
 *   double jamais l'envoi ;
 * - un retrait n'est « payé » qu'après la vérification auprès de SasPay (jamais sur le contenu d'une notification) ;
 * - tant que l'issue est inconnue, rien n'est relancé avec une nouvelle clé ;
 * - au moindre réglage refusé par SasPay, ou après plusieurs échecs d'affilée, l'envoi automatique se met
 *   en pause et l'équipe est prévenue.
 */
@Injectable()
export class PayoutsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PayoutsService.name);
  private readonly sweepMs: number;
  private readonly checkMs: number;
  private cooldownUntil = 0;
  /** Un seul traitement à la fois par envoi. */
  private readonly busy = new Map<string, Promise<void>>();

  constructor(
    @InjectQueue(PAYOUTS_QUEUE) private readonly queue: Queue,
    private readonly prisma: PrismaService,
    private readonly saspay: SaspayClient,
    private readonly emailService: EmailService,
    configService: ConfigService,
  ) {
    const sweep = Number(configService.get<string>('PAYOUT_SWEEP_MS'));
    this.sweepMs = Number.isFinite(sweep) && sweep >= 200 ? sweep : 30_000;
    const check = Number(configService.get<string>('PAYOUT_CHECK_MS'));
    this.checkMs = Number.isFinite(check) && check >= 200 ? check : 30_000;
  }

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler('suivi-envois', { every: this.sweepMs }, { name: 'tour', data: {}, opts: { removeOnComplete: 20, removeOnFail: 50 } });
    } catch (error) {
      this.logger.error(`Planification du suivi des envois impossible : ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // ─────────────────────────────────────────────
  // Réglages
  // ─────────────────────────────────────────────

  private async settings(db: Db = this.prisma): Promise<MarketplaceSettings> {
    return db.marketplaceSettings.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
  }

  /** Envoi automatique possible : activé par l'admin, pas en pause, et SasPay installé. */
  private automaticOn(settings: MarketplaceSettings): boolean {
    return settings.autoPayouts && !settings.autoPayoutsPausedAt && this.saspay.configured;
  }

  async updateSettings(dto: UpdatePayoutSettingsDto) {
    await this.settings();
    if (dto.autoPayouts && !this.saspay.configured) {
      throw new ServiceUnavailableException("SasPay n'est pas installé sur le serveur : l'envoi automatique ne peut pas être activé.");
    }
    await this.prisma.marketplaceSettings.update({
      where: { id: 'default' },
      data: {
        autoPayouts: dto.autoPayouts,
        autoPayoutSellerDaily: dto.autoPayoutSellerDaily,
        autoPayoutDailyTotal: dto.autoPayoutDailyTotal,
        // Enregistrer lève la pause : l'admin a vu le problème et décide.
        autoPayoutsPausedAt: null,
        autoPayoutsPausedReason: null,
      },
    });
    this.logger.log(
      `Envoi automatique des retraits ${dto.autoPayouts ? 'activé' : 'désactivé'} (plafonds : ${dto.autoPayoutSellerDaily} FCFA par vendeur, ${dto.autoPayoutDailyTotal} FCFA au total, sur 24 h)`,
    );
    if (dto.autoPayouts) await this.replanWaiting();
    return this.adminStatus();
  }

  /** Après l'activation : les retraits demandés pendant que l'envoi automatique était arrêté sont replanifiés. */
  private async replanWaiting(): Promise<void> {
    const waiting = await this.prisma.withdrawal.findMany({ where: { status: 'pending', sendAfter: null, waitReason: null }, orderBy: { createdAt: 'asc' }, take: 200 });
    for (const w of waiting) {
      const plan = await this.plan(this.prisma, w);
      await this.prisma.withdrawal.updateMany({ where: { id: w.id, status: 'pending' }, data: plan });
      if (plan.sendAfter && plan.sendAfter <= new Date()) await this.enqueueSend(w.id);
    }
  }

  // ─────────────────────────────────────────────
  // Retraits des vendeurs
  // ─────────────────────────────────────────────

  /** Somme des envois automatiques de retraits des 24 dernières heures (en cours ou réussis). */
  private async sentLastDay(db: Db, sellerId?: string): Promise<number> {
    const result = await db.payout.aggregate({
      where: {
        kind: 'withdrawal',
        trigger: 'auto',
        status: { in: ['sending', 'pending', 'success'] },
        createdAt: { gt: new Date(Date.now() - DAY_MS) },
        ...(sellerId ? { withdrawal: { is: { sellerId } } } : {}),
      },
      _sum: { amount: true },
    });
    return result._sum.amount ?? 0;
  }

  /** Quand ce retrait peut partir tout seul (voir planWithdrawal). Fonctionne dans une transaction. */
  async plan(db: Db, w: WithdrawalForPlan): Promise<{ sendAfter: Date | null; waitReason: string | null }> {
    const settings = await this.settings(db);
    if (!settings.autoPayouts || !this.saspay.configured) return { sendAfter: null, waitReason: null };
    const seller = await db.seller.findUnique({ where: { id: w.sellerId }, select: { status: true, payoutsHeldUntil: true } });
    const identity = await db.identityCheck.findFirst({ where: { sellerId: w.sellerId, status: 'approved' }, orderBy: { createdAt: 'desc' }, select: { fullName: true } });
    const trusted = await db.withdrawal.count({ where: { sellerId: w.sellerId, phone: w.phone, status: 'paid' } });
    return planWithdrawal({
      now: new Date(),
      requestedAt: w.createdAt,
      automatic: true,
      sellerStatus: seller?.status ?? null,
      heldUntil: seller?.payoutsHeldUntil ?? null,
      amount: w.amount,
      trustedNumber: trusted > 0,
      nameMatches: identity ? sameName(w.accountName, identity.fullName) : false,
      sellerSent24h: await this.sentLastDay(db, w.sellerId),
      totalSent24h: await this.sentLastDay(db),
      sellerDaily: settings.autoPayoutSellerDaily,
      dailyTotal: settings.autoPayoutDailyTotal,
      delayMs: payoutSecurityDelayMs(),
    });
  }

  /** Envoi automatique dès que possible (file BullMQ : la demande du vendeur répond sans attendre SasPay). */
  async enqueueSend(withdrawalId: string): Promise<void> {
    try {
      await this.queue.add('envoi', { withdrawalId }, { removeOnComplete: 50, removeOnFail: 50 });
    } catch (error) {
      // Le tour de suivi le reprendra.
      this.logger.warn(`Envoi du retrait ${withdrawalId} non programmé : ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Envoie un retrait par SasPay. Automatique : seulement si l'envoi automatique est actif et que les
   * règles le permettent encore (plafonds, compte actif…). Admin : tout de suite, sur sa décision.
   */
  async sendWithdrawal(withdrawalId: string, trigger: 'auto' | 'admin'): Promise<void> {
    if (!this.saspay.configured) {
      if (trigger === 'admin') throw new ServiceUnavailableException("SasPay n'est pas installé sur le serveur : envoyez l'argent à la main.");
      return;
    }
    const withdrawal = await this.prisma.withdrawal.findUnique({ where: { id: withdrawalId } });
    if (!withdrawal) {
      if (trigger === 'admin') throw new NotFoundException('Retrait introuvable');
      return;
    }
    if (withdrawal.status !== 'pending') {
      if (trigger === 'admin') throw new ConflictException('Ce retrait a déjà été traité ou est en cours d’envoi.');
      return;
    }
    if (trigger === 'auto') {
      const settings = await this.settings();
      if (!this.automaticOn(settings) || !withdrawal.sendAfter || withdrawal.sendAfter > new Date()) return;
      // Les règles sont revues au moment de l'envoi : un plafond a pu être atteint entre-temps.
      const plan = await this.plan(this.prisma, withdrawal);
      if (!plan.sendAfter || plan.sendAfter > new Date()) {
        await this.prisma.withdrawal.updateMany({ where: { id: withdrawalId, status: 'pending' }, data: plan });
        return;
      }
    }

    const payout = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.withdrawal.updateMany({
        where: { id: withdrawalId, status: 'pending', ...(trigger === 'auto' ? { sendAfter: { lte: new Date() } } : {}) },
        data: { status: 'processing', waitReason: null },
      });
      if (moved.count === 0) return null;
      return tx.payout.create({
        data: {
          kind: 'withdrawal',
          withdrawalId,
          amount: withdrawal.amount,
          operator: withdrawal.operator,
          phone: withdrawal.phone,
          // Les frais d'envoi sont à la charge du vendeur : déduits du montant reçu.
          feeMode: 'DEDUCTED',
          trigger,
        },
      });
    });
    if (!payout) {
      if (trigger === 'admin') throw new ConflictException('Ce retrait a déjà été traité ou est en cours d’envoi.');
      return;
    }
    this.logger.log(`Retrait ${withdrawalId} : envoi SasPay de ${withdrawal.amount} FCFA (${trigger === 'auto' ? 'automatique' : "demandé par l'admin"})`);
    await this.exclusive(payout.id, () => this.initiate(payout));
  }

  // ─────────────────────────────────────────────
  // Remboursements des clients
  // ─────────────────────────────────────────────

  /** Remboursement accordé renvoyé au client par SasPay ; les frais sont à la charge de BlackStore. */
  async refundDispute(disputeId: string): Promise<void> {
    if (!this.saspay.configured) throw new ServiceUnavailableException("SasPay n'est pas installé sur le serveur : renvoyez l'argent à la main.");
    const payout = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM disputes WHERE id = ${disputeId} FOR UPDATE`;
      const dispute = await tx.dispute.findUnique({
        where: { id: disputeId },
        select: { status: true, refundOperator: true, refundPhone: true, orderItem: { select: { priceAtPurchase: true } }, payouts: { where: { status: { in: ['sending', 'pending', 'success'] } }, select: { id: true } } },
      });
      if (!dispute) throw new NotFoundException('Litige introuvable');
      if (dispute.status !== 'accepted') throw new ConflictException('Seul un remboursement accordé et pas encore envoyé peut partir par SasPay.');
      if (dispute.payouts.length > 0) throw new ConflictException('Un remboursement SasPay est déjà en cours pour ce litige.');
      if (dispute.orderItem.priceAtPurchase <= 0) throw new ConflictException('Rien à rembourser : ce produit était gratuit.');
      return tx.payout.create({
        data: {
          kind: 'refund',
          disputeId,
          amount: dispute.orderItem.priceAtPurchase,
          operator: dispute.refundOperator,
          phone: dispute.refundPhone,
          // Le client récupère tout ce qu'il a payé : les frais d'envoi s'ajoutent, payés par BlackStore.
          feeMode: 'ADD_ON',
          trigger: 'admin',
        },
      });
    });
    this.logger.log(`Litige ${disputeId} : remboursement SasPay de ${payout.amount} FCFA`);
    await this.exclusive(payout.id, () => this.initiate(payout));
  }

  // ─────────────────────────────────────────────
  // Envoi et suivi
  // ─────────────────────────────────────────────

  private async exclusive(payoutId: string, work: () => Promise<void>): Promise<void> {
    const running = this.busy.get(payoutId);
    if (running) return running;
    const task = work().finally(() => this.busy.delete(payoutId));
    this.busy.set(payoutId, task);
    return task;
  }

  /** Demande d'envoi à SasPay, toujours avec la même clé d'idempotence (l'id de l'envoi). */
  private async initiate(payout: Payout): Promise<void> {
    const current = await this.prisma.payout.update({ where: { id: payout.id }, data: { sendAttempts: { increment: 1 } } });
    if (current.status !== 'sending') return;
    const label =
      current.kind === 'withdrawal'
        ? `Retrait BlackStore ${current.withdrawalId?.slice(0, 8).toUpperCase()}`
        : `Remboursement BlackStore ${current.disputeId?.slice(0, 8).toUpperCase()}`;
    let response: { id?: string };
    try {
      response = await this.saspay.initializePayout(
        {
          amount: toSaspayAmount(current.amount),
          currency: 'XAF',
          country: 'CM',
          description: label,
          customer: { phone: current.phone },
          method: SASPAY_PAYOUT_METHOD[current.operator],
          recipient: { msisdn: localMsisdn(current.phone) },
          fee_charge_mode: current.feeMode === 'ADD_ON' ? 'ADD_ON' : 'DEDUCTED',
          metadata: { payout_id: current.id, kind: current.kind, ...(current.withdrawalId ? { withdrawal_id: current.withdrawalId } : { dispute_id: current.disputeId ?? '' }) },
        },
        current.id,
      );
    } catch (error) {
      const verdict = classifyInitError(error);
      if (error instanceof SaspayError && error.status === 429) this.cooldownUntil = Date.now() + COOLDOWN_MS;
      if (verdict.kind === 'retry') {
        // Issue inconnue : l'envoi a peut-être été créé. On redemandera avec la même clé.
        await this.prisma.payout.updateMany({ where: { id: current.id, status: 'sending' }, data: { error: verdict.message } });
        this.logger.warn(`Envoi ${current.id} : ${verdict.message} (essai ${current.sendAttempts}/${MAX_SEND_ATTEMPTS}), nouvelle demande plus tard`);
        if (current.sendAttempts >= MAX_SEND_ATTEMPTS) await this.alertStuck(current, `SasPay ne répond pas (${verdict.message})`);
        return;
      }
      // Refus net de SasPay : rien n'est parti.
      const failed = await this.prisma.payout.updateMany({ where: { id: current.id, status: 'sending' }, data: { status: 'failed', error: verdict.message } });
      if (failed.count === 0) return;
      this.logger.warn(`Envoi ${current.id} refusé par SasPay : ${verdict.message}`);
      if (verdict.kind === 'pause') await this.pauseAutomatic(verdict.message);
      await this.afterFailure(current, verdict.message);
      return;
    }
    if (!response?.id || typeof response.id !== 'string') {
      await this.prisma.payout.updateMany({ where: { id: current.id, status: 'sending' }, data: { error: 'réponse de SasPay sans identifiant' } });
      this.logger.warn(`Envoi ${current.id} : réponse de SasPay sans identifiant, nouvelle demande plus tard`);
      return;
    }
    const accepted = await this.prisma.payout.updateMany({ where: { id: current.id, status: 'sending' }, data: { saspayId: response.id.slice(0, 64), status: 'pending', error: null } });
    if (accepted.count === 0) {
      // Envoi abandonné entre-temps : SasPay l'a pourtant accepté. L'équipe doit le voir.
      this.logger.error(`Envoi ${current.id} accepté par SasPay (${response.id}) alors qu'il n'était plus « sans réponse » : à vérifier`);
      await this.alertStuck({ ...current, saspayId: response.id }, `SasPay a accepté l'envoi (identifiant ${response.id}) après son abandon : vérifiez-le avant tout nouvel envoi`);
      return;
    }
    this.logger.log(`Envoi ${current.id} accepté par SasPay (${response.id}) : en attente de l'opérateur`);
  }

  /** Vérification auprès de SasPay : seul SUCCESS fait passer un retrait à « payé ». */
  async check(payoutId: string): Promise<void> {
    await this.exclusive(payoutId, () => this.runCheck(payoutId));
  }

  private async runCheck(payoutId: string): Promise<void> {
    const payout = await this.prisma.payout.findUnique({ where: { id: payoutId } });
    if (!payout || payout.status !== 'pending' || !payout.saspayId) return;
    let verified: VerifiedPayout;
    try {
      verified = await this.saspay.verifyPayout(payout.saspayId);
    } catch (error) {
      if (error instanceof SaspayError && error.status === 429) this.cooldownUntil = Date.now() + COOLDOWN_MS;
      await this.prisma.payout.update({ where: { id: payout.id }, data: { checks: { increment: 1 }, lastCheckedAt: new Date() } });
      this.logger.warn(`Vérification de l'envoi ${payout.id} impossible : ${error instanceof Error ? error.message : String(error)}`);
      await this.alertIfOld(payout);
      return;
    }
    const status = String(verified.status ?? '').toUpperCase();
    if (status === 'SUCCESS') {
      const requested = fcfaOrNull(verified.requested_amount);
      const anomaly =
        (verified.flow_direction && verified.flow_direction !== 'OUTBOUND') ||
        (requested !== null && requested !== payout.amount) ||
        (verified.currency && verified.currency !== 'XAF');
      if (anomaly) {
        const message = `réponse de SasPay incohérente (montant ${verified.requested_amount ?? '?'} ${verified.currency ?? ''}, sens ${verified.flow_direction ?? '?'})`;
        await this.prisma.payout.update({ where: { id: payout.id }, data: { error: message, checks: { increment: 1 }, lastCheckedAt: new Date() } });
        await this.pauseAutomatic(`envoi ${payout.saspayId} : ${message}`);
        await this.alertStuck(payout, message);
        return;
      }
      const net = fcfaOrNull(verified.net_amount);
      const clientFee = fcfaOrNull(verified.client_fee);
      const fee = clientFee ?? (net !== null && payout.feeMode === 'DEDUCTED' ? payout.amount - net : null);
      const done = await this.prisma.payout.updateMany({
        where: { id: payout.id, status: 'pending' },
        data: {
          status: 'success',
          reference: verified.reference?.slice(0, 100) ?? null,
          fee,
          netAmount: net ?? (payout.feeMode === 'ADD_ON' ? payout.amount : fee !== null ? payout.amount - fee : null),
          debitedAmount: fcfaOrNull(verified.debited_amount),
          error: null,
          checks: { increment: 1 },
          lastCheckedAt: new Date(),
        },
      });
      if (done.count === 0) return;
      await this.afterSuccess(payout.id);
      return;
    }
    if (status === 'FAILED' || status === 'CANCELLED' || status === 'CANCELED' || status === 'EXPIRED') {
      const message = `envoi ${status === 'FAILED' ? 'refusé' : 'annulé'} par l'opérateur`;
      const done = await this.prisma.payout.updateMany({ where: { id: payout.id, status: 'pending' }, data: { status: 'failed', error: message, checks: { increment: 1 }, lastCheckedAt: new Date() } });
      if (done.count === 0) return;
      this.logger.warn(`Envoi ${payout.id} échoué chez SasPay (${status})`);
      await this.afterFailure(payout, message);
      return;
    }
    await this.prisma.payout.update({ where: { id: payout.id }, data: { checks: { increment: 1 }, lastCheckedAt: new Date() } });
    await this.alertIfOld(payout);
  }

  private async afterSuccess(payoutId: string): Promise<void> {
    const payout = await this.prisma.payout.findUniqueOrThrow({ where: { id: payoutId } });
    const reference = payout.reference ?? payout.saspayId ?? payout.id;
    if (payout.kind === 'withdrawal' && payout.withdrawalId) {
      const moved = await this.prisma.withdrawal.updateMany({
        where: { id: payout.withdrawalId, status: 'processing' },
        data: { status: 'paid', transferReference: reference, processedAt: new Date(), paidVia: 'saspay', fee: payout.fee, netAmount: payout.netAmount, waitReason: null },
      });
      if (moved.count === 0) {
        this.logger.error(`Envoi ${payout.id} réussi mais le retrait ${payout.withdrawalId} n'était plus « en cours » : à vérifier`);
        return;
      }
      const withdrawal = await this.prisma.withdrawal.findUniqueOrThrow({ where: { id: payout.withdrawalId }, include: { seller: { select: { email: true, firstName: true } } } });
      this.logger.log(`Retrait ${withdrawal.id} payé par SasPay (${reference})`);
      await this.emailService.sendSellerWithdrawalPaid(withdrawal.seller.email, withdrawal.seller.firstName, withdrawal);
      return;
    }
    if (payout.kind === 'refund' && payout.disputeId) {
      const moved = await this.prisma.dispute.updateMany({ where: { id: payout.disputeId, status: 'accepted' }, data: { status: 'refunded', refundReference: reference, refundedAt: new Date() } });
      if (moved.count === 0) {
        this.logger.error(`Remboursement ${payout.id} réussi mais le litige ${payout.disputeId} n'était plus « accordé » : à vérifier`);
        return;
      }
      const dispute = await this.prisma.dispute.findUniqueOrThrow({
        where: { id: payout.disputeId },
        include: { orderItem: { select: { priceAtPurchase: true, product: { select: { name: true } }, order: { select: { buyerEmail: true, buyerName: true } } } } },
      });
      this.logger.log(`Litige ${dispute.reference} : remboursement envoyé par SasPay (${reference})`);
      await this.emailService.sendDisputeRefunded(dispute.orderItem.order.buyerEmail, dispute.orderItem.order.buyerName, {
        reference: dispute.reference,
        productName: dispute.orderItem.product.name,
        amount: dispute.orderItem.priceAtPurchase,
        operatorLabel: OPERATOR_LABELS[dispute.refundOperator],
        phone: dispute.refundPhone,
        transferReference: reference,
      });
    }
  }

  /** Rien n'est parti : le retrait revient « à envoyer » pour l'équipe ; vendeur et équipe sont prévenus. */
  private async afterFailure(payout: Payout, reason: string): Promise<void> {
    if (payout.kind === 'withdrawal' && payout.withdrawalId) {
      const moved = await this.prisma.withdrawal.updateMany({
        where: { id: payout.withdrawalId, status: 'processing' },
        data: {
          status: 'pending',
          sendAfter: null,
          waitReason: `L'envoi par SasPay n'a pas abouti (${reason}) : l'équipe BlackStore va le traiter. Si le numéro est faux, annulez la demande et refaites-la.`.slice(0, 300),
        },
      });
      if (moved.count > 0) {
        const withdrawal = await this.prisma.withdrawal.findUniqueOrThrow({ where: { id: payout.withdrawalId }, include: { seller: { select: { email: true, firstName: true, lastName: true } } } });
        await this.emailService.sendSellerWithdrawalSendFailed(withdrawal.seller.email, withdrawal.seller.firstName, { amount: withdrawal.amount, operator: withdrawal.operator, phone: withdrawal.phone, reason });
        await this.alertAdmins(
          'Retrait non envoyé par SasPay',
          [
            `Le retrait de ${fcfa(withdrawal.amount)} de ${withdrawal.seller.firstName} ${withdrawal.seller.lastName} vers ${OPERATOR_LABELS[withdrawal.operator]} (${withdrawal.phone}) n'a pas pu partir : ${reason}.`,
            "Aucun argent n'est parti. Dans « Retraits », renvoyez-le par SasPay, payez-le à la main ou refusez-le.",
          ],
          '/retraits',
        );
      }
      if (payout.trigger === 'auto') await this.pauseAfterRepeatedFailures();
      return;
    }
    if (payout.kind === 'refund') {
      const dispute = payout.disputeId ? await this.prisma.dispute.findUnique({ where: { id: payout.disputeId }, select: { reference: true } }) : null;
      await this.alertAdmins(
        'Remboursement non envoyé par SasPay',
        [
          `Le remboursement de ${fcfa(payout.amount)} (litige ${dispute?.reference ?? ''}) vers ${OPERATOR_LABELS[payout.operator]} (${payout.phone}) n'a pas pu partir : ${reason}.`,
          "Aucun argent n'est parti. Dans « Litiges », réessayez ou renvoyez l'argent à la main.",
        ],
        '/litiges',
      );
    }
  }

  /** Plusieurs envois automatiques échoués d'affilée : quelque chose ne va pas, on s'arrête. */
  private async pauseAfterRepeatedFailures(): Promise<void> {
    const last = await this.prisma.payout.findMany({
      where: { kind: 'withdrawal', trigger: 'auto', status: { in: ['success', 'failed'] } },
      orderBy: { updatedAt: 'desc' },
      take: FAILURES_BEFORE_PAUSE,
      select: { status: true },
    });
    if (last.length === FAILURES_BEFORE_PAUSE && last.every((p) => p.status === 'failed')) {
      await this.pauseAutomatic(`${FAILURES_BEFORE_PAUSE} envois automatiques ont échoué d'affilée`);
    }
  }

  /** Met l'envoi automatique en pause (une seule alerte par pause). */
  private async pauseAutomatic(reason: string): Promise<void> {
    const paused = await this.prisma.marketplaceSettings.updateMany({
      where: { id: 'default', autoPayouts: true, autoPayoutsPausedAt: null },
      data: { autoPayoutsPausedAt: new Date(), autoPayoutsPausedReason: reason.slice(0, 300) },
    });
    if (paused.count === 0) return;
    this.logger.error(`Envoi automatique des retraits mis en pause : ${reason}`);
    await this.alertAdmins(
      'Envoi automatique des retraits en pause',
      [
        `L'envoi automatique des retraits s'est arrêté : ${reason}.`,
        "Les nouveaux retraits attendent sans rien envoyer. Corrigez le problème (souvent dans le tableau de bord SasPay), puis réactivez l'envoi automatique dans « Paiement en ligne ».",
      ],
      '/paiement-en-ligne',
    );
  }

  /** Envoi en attente depuis plus de 24 heures, ou issue toujours inconnue : l'équipe vérifie chez SasPay. */
  private async alertIfOld(payout: Payout): Promise<void> {
    if (Date.now() - payout.createdAt.getTime() < DAY_MS) return;
    await this.alertStuck(payout, "SasPay n'a toujours pas confirmé l'envoi après 24 heures");
  }

  private async alertStuck(payout: Payout, why: string): Promise<void> {
    const marked = await this.prisma.payout.updateMany({ where: { id: payout.id, alertedAt: null }, data: { alertedAt: new Date() } });
    if (marked.count === 0) return;
    await this.alertAdmins(
      payout.kind === 'withdrawal' ? 'Retrait SasPay à vérifier' : 'Remboursement SasPay à vérifier',
      [
        `Envoi de ${fcfa(payout.amount)} vers ${OPERATOR_LABELS[payout.operator]} (${payout.phone}) : ${why}.`,
        `Identifiant chez SasPay : ${payout.saspayId ?? 'aucun (demande sans réponse)'} ; clé d'idempotence : ${payout.id}.`,
        "Ne renvoyez pas l'argent à la main avant d'avoir vérifié cet envoi dans le tableau de bord SasPay : il a peut-être abouti.",
      ],
      payout.kind === 'withdrawal' ? '/retraits' : '/litiges',
    );
  }

  private async alertAdmins(subject: string, lines: string[], page: '/retraits' | '/litiges' | '/paiement-en-ligne'): Promise<void> {
    const admins = await this.prisma.admin.findMany({ where: { isActive: true }, select: { email: true } });
    for (const admin of admins) await this.emailService.sendAdminPayoutAlert(admin.email, subject, lines, page);
  }

  /**
   * Notification SasPay (transaction.success ou .failed) : si elle concerne un envoi, on le revérifie
   * (son contenu ne fait jamais foi). Renvoie true quand c'est un envoi, pour ne pas la traiter comme un paiement.
   */
  async onTransactionEvent(data: Record<string, unknown> | undefined): Promise<boolean> {
    const id = typeof data?.id === 'string' ? data.id : null;
    if (id) {
      const payout = await this.prisma.payout.findUnique({ where: { saspayId: id }, select: { id: true } });
      if (payout) {
        await this.check(payout.id);
        return true;
      }
    }
    // Envoi dont SasPay n'a pas encore rendu l'identifiant : le tour de suivi s'en charge.
    return String(data?.type ?? '').toUpperCase() === 'RETRAIT';
  }

  /** Tour de suivi : demandes restées sans réponse, envois en attente, retraits arrivés à leur heure. */
  async runDue(): Promise<void> {
    if (!this.saspay.configured || Date.now() < this.cooldownUntil) return;
    const now = Date.now();

    const unanswered = await this.prisma.payout.findMany({
      where: { status: 'sending', createdAt: { gt: new Date(now - SAME_KEY_RETRY_MS) } },
      orderBy: { updatedAt: 'asc' },
      take: SWEEP_LIMIT,
    });
    for (const payout of unanswered) {
      // Nouvelle demande (même clé) après 1, 2, 4, 8… tours, puis toutes les 30 minutes au plus ; l'équipe est
      // prévenue après MAX_SEND_ATTEMPTS demandes sans réponse.
      const wait = Math.min(this.checkMs * 2 ** Math.min(20, Math.max(0, payout.sendAttempts - 1)), MAX_RETRY_WAIT_MS);
      if (now - payout.updatedAt.getTime() < wait || this.busy.has(payout.id)) continue;
      await this.exclusive(payout.id, () => this.initiate(payout));
      if (Date.now() < this.cooldownUntil) return;
    }

    const pending = await this.prisma.payout.findMany({
      where: { status: 'pending' },
      orderBy: [{ lastCheckedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
      take: 200,
    });
    const due = pending.filter((p) => {
      const age = now - p.createdAt.getTime();
      const every = age < 15 * 60_000 ? this.checkMs : age < 2 * 3600_000 ? this.checkMs * 6 : this.checkMs * 30;
      return !p.lastCheckedAt || now - p.lastCheckedAt.getTime() >= every;
    });
    for (const payout of due.slice(0, SWEEP_LIMIT)) {
      await this.check(payout.id);
      if (Date.now() < this.cooldownUntil) return;
    }

    const settings = await this.settings();
    if (!this.automaticOn(settings)) return;
    const ready = await this.prisma.withdrawal.findMany({ where: { status: 'pending', sendAfter: { lte: new Date() } }, orderBy: { sendAfter: 'asc' }, take: 20, select: { id: true } });
    for (const w of ready) {
      try {
        await this.sendWithdrawal(w.id, 'auto');
      } catch (error) {
        this.logger.error(`Envoi automatique du retrait ${w.id} : ${error instanceof Error ? error.message : String(error)}`);
      }
      if (Date.now() < this.cooldownUntil) return;
    }
  }

  /** Revérification demandée par l'admin (envoi en attente, ou demande restée sans réponse). */
  async recheck(payoutId: string) {
    const payout = await this.prisma.payout.findUnique({ where: { id: payoutId } });
    if (!payout) throw new NotFoundException('Envoi introuvable');
    if (payout.status === 'pending') await this.check(payout.id);
    else if (payout.status === 'sending') {
      if (Date.now() - payout.createdAt.getTime() > SAME_KEY_RETRY_MS) {
        throw new ConflictException(
          `Demande sans réponse depuis plus de 23 heures : la redemander pourrait créer un second envoi. Cherchez-la dans le tableau de bord SasPay (clé d'idempotence ${payout.id}) ; si rien n'est parti, abandonnez-la.`,
        );
      }
      await this.exclusive(payout.id, () => this.initiate(payout));
    }
    return PayoutsService.payoutView(await this.prisma.payout.findUniqueOrThrow({ where: { id: payoutId } }));
  }

  /**
   * L'admin abandonne une demande restée sans réponse de SasPay, après avoir vérifié dans le tableau de bord
   * SasPay que rien n'est parti : le retrait revient « à décider » (ou le remboursement peut être refait).
   * Impossible une fois que SasPay a accepté l'envoi (identifiant reçu) : l'argent est peut-être en route.
   */
  async abandon(payoutId: string) {
    const payout = await this.prisma.payout.findUnique({ where: { id: payoutId } });
    if (!payout) throw new NotFoundException('Envoi introuvable');
    // Une demande en cours d'envoi se termine d'abord ; si SasPay l'accepte malgré tout, l'abandon est refusé.
    await this.busy.get(payout.id)?.catch(() => undefined);
    const message = "abandonné par l'admin, SasPay n'ayant jamais répondu";
    const done = await this.prisma.payout.updateMany({ where: { id: payout.id, status: 'sending' }, data: { status: 'failed', error: message } });
    if (done.count === 0) {
      throw new ConflictException('Seule une demande restée sans réponse de SasPay peut être abandonnée : celle-ci a déjà une issue ou est chez l’opérateur.');
    }
    this.logger.warn(`Envoi ${payout.id} abandonné par l'admin (aucune réponse de SasPay)`);
    await this.afterFailure(payout, message);
    return PayoutsService.payoutView(await this.prisma.payout.findUniqueOrThrow({ where: { id: payoutId } }));
  }

  // ─────────────────────────────────────────────
  // Vues
  // ─────────────────────────────────────────────

  /** Frais d'envoi par réseau (pour l'estimation affichée au vendeur) et envoi automatique actif ou non. */
  async sellerInfo() {
    const settings = await this.settings();
    const automatic = this.automaticOn(settings);
    let fees: Record<'orange' | 'mtn', unknown> = { orange: null, mtn: null };
    if (this.saspay.configured) {
      try {
        const rates = await this.saspay.myRates();
        const tiersOf = (code: string) => {
          const rate = rates.find((r) => r.network_code === code);
          return rate?.payout?.available === false ? null : rate?.payout?.tiers ?? null;
        };
        fees = { orange: tiersOf('orange_cm'), mtn: tiersOf('mtn_cm') };
      } catch {
        // Sans les tarifs, le vendeur voit seulement que des frais s'appliquent.
      }
    }
    return { automatic, delayHours: payoutSecurityDelayMs() / 3600_000, fees };
  }

  async adminStatus() {
    const settings = await this.settings();
    let balance: { available: number | null; pending: number | null; frozen: boolean } | null = null;
    let balanceError: string | null = null;
    let networks: { orange: boolean | null; mtn: boolean | null } = { orange: null, mtn: null };
    if (this.saspay.configured) {
      try {
        const balances = await this.saspay.balances();
        const cm = balances.find((b) => b.currency === 'XAF' && (!b.country || b.country === 'CM')) ?? balances.find((b) => b.currency === 'XAF');
        balance = cm ? { available: fcfaOrNull(cm.available_amount), pending: fcfaOrNull(cm.pending_amount), frozen: !!cm.is_frozen } : { available: 0, pending: 0, frozen: false };
      } catch (error) {
        balanceError = error instanceof SaspayError && (error.status === 401 || error.status === 403) ? 'SasPay refuse de montrer le solde à cette clé.' : 'SasPay ne répond pas pour le moment.';
      }
      try {
        const rates = await this.saspay.myRates();
        const available = (code: string) => {
          const rate = rates.find((r) => r.network_code === code);
          return rate ? rate.payout?.available !== false && !!rate.payout : null;
        };
        networks = { orange: available('orange_cm'), mtn: available('mtn_cm') };
      } catch {
        // Tarifs indisponibles : affichés comme inconnus.
      }
    }
    const since = new Date(Date.now() - DAY_MS);
    const [sentToday, recent, waitingForAdmin, scheduled] = await Promise.all([
      this.prisma.payout.aggregate({ where: { status: 'success', updatedAt: { gt: since } }, _sum: { amount: true }, _count: true }),
      this.prisma.payout.findMany({
        orderBy: { createdAt: 'desc' },
        take: 30,
        include: {
          withdrawal: { select: { seller: { select: { firstName: true, lastName: true } } } },
          dispute: { select: { reference: true } },
        },
      }),
      this.prisma.withdrawal.count({ where: { status: 'pending', sendAfter: null } }),
      this.prisma.withdrawal.count({ where: { status: 'pending', sendAfter: { not: null } } }),
    ]);
    return {
      configured: this.saspay.configured,
      mode: this.saspay.mode,
      settings: {
        autoPayouts: settings.autoPayouts,
        autoPayoutSellerDaily: settings.autoPayoutSellerDaily,
        autoPayoutDailyTotal: settings.autoPayoutDailyTotal,
        paused: settings.autoPayoutsPausedAt ? { at: settings.autoPayoutsPausedAt, reason: settings.autoPayoutsPausedReason } : null,
      },
      automatic: this.automaticOn(settings),
      securityDelayHours: payoutSecurityDelayMs() / 3600_000,
      balance,
      balanceError,
      networks,
      last24h: { count: sentToday._count, amount: sentToday._sum.amount ?? 0 },
      withdrawals: { waitingForAdmin, scheduled },
      recent: recent.map((p) => ({
        ...PayoutsService.payoutView(p),
        who: p.withdrawal ? `${p.withdrawal.seller.firstName} ${p.withdrawal.seller.lastName}` : p.dispute ? `Litige ${p.dispute.reference}` : null,
      })),
    };
  }

  static payoutView(p: Payout) {
    return {
      id: p.id,
      kind: p.kind,
      amount: p.amount,
      operator: p.operator,
      phone: p.phone,
      trigger: p.trigger,
      status: p.status,
      saspayId: p.saspayId,
      reference: p.reference,
      fee: p.fee,
      netAmount: p.netAmount,
      error: p.error,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }
}
