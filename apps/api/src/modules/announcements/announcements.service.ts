import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Product, ProductAnnouncement } from '@prisma/client';
import { PrismaService } from '@/prisma';
import { EmailService } from '../email/email.service';
import { PUBLIC_PRODUCT_WHERE } from '../products/product-visibility';
import { maskEmail, readUnsubscribeToken, unsubscribeKey, unsubscribeToken } from './unsubscribe-token';

export const ANNOUNCEMENTS_QUEUE = 'announcements';
export interface AnnouncementJob {
  announcementId: string;
}

/**
 * Un e-mail par seconde par défaut : ménage le serveur d'envoi et la réputation de l'adresse d'expédition
 * (ANNOUNCEMENT_SEND_INTERVAL_MS le raccourcit pour les essais).
 */
const DEFAULT_SEND_INTERVAL_MS = 1000;
/** Deux annonces du même produit à moins de 10 minutes d'écart : sûrement un double clic. */
const RESEND_GUARD_MS = 10 * 60_000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Annonces de mises à jour de produits : l'admin publie un nouveau fichier puis clique « Annoncer la mise à
 * jour ». Toutes les adresses des commandes payées (ou remboursées) sont prévenues, sauf celles qui se sont
 * désinscrites. Les clients qui ont déjà le produit reçoivent un nouveau lien de téléchargement.
 */
@Injectable()
export class AnnouncementsService {
  private readonly logger = new Logger(AnnouncementsService.name);
  private readonly unsubscribeKey: Buffer;
  private readonly sendIntervalMs: number;

  constructor(
    @InjectQueue(ANNOUNCEMENTS_QUEUE) private readonly queue: Queue<AnnouncementJob>,
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
  ) {
    this.unsubscribeKey = unsubscribeKey(configService.get<string>('JWT_SECRET') ?? '');
    const interval = Number(configService.get<string>('ANNOUNCEMENT_SEND_INTERVAL_MS'));
    this.sendIntervalMs = Number.isFinite(interval) && interval >= 0 ? interval : DEFAULT_SEND_INTERVAL_MS;
  }

  private storefrontUrl(): string {
    return this.configService.get<string>('STOREFRONT_URL', 'http://localhost:3001').replace(/\/+$/, '');
  }

  private apiUrl(): string {
    return this.configService.get<string>('API_PUBLIC_URL', 'http://localhost:3000').replace(/\/+$/, '');
  }

  /** Toutes les adresses des commandes payées ou remboursées, en minuscules, sans les désinscrits. */
  private async recipients(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ email: string }[]>`
      SELECT DISTINCT lower(trim(o.buyer_email)) AS email
      FROM orders o
      WHERE o.status IN ('paid', 'refunded')
        AND lower(trim(o.buyer_email)) NOT IN (SELECT email FROM email_unsubscribes)
      ORDER BY 1`;
    return rows.map((row) => row.email).filter((email) => EMAIL_PATTERN.test(email));
  }

  private view(a: ProductAnnouncement) {
    return {
      id: a.id,
      message: a.message,
      status: a.status,
      recipients: a.recipients,
      sent: a.sent,
      failed: a.failed,
      createdAt: a.createdAt,
      finishedAt: a.finishedAt,
    };
  }

  /** Ce que l'admin voit avant d'envoyer : destinataires, désinscrits, clients du produit, annonces passées. */
  async overview(productId: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, name: true, slug: true, isActive: true, filePath: true },
    });
    if (!product) {
      throw new NotFoundException('Produit introuvable');
    }
    const [recipients, unsubscribed, buyers, history] = await Promise.all([
      this.recipients(),
      this.prisma.emailUnsubscribe.count(),
      this.prisma.$queryRaw<{ count: number }[]>`
        SELECT count(DISTINCT lower(trim(o.buyer_email)))::int AS count
        FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE oi.product_id = ${productId} AND o.status = 'paid'`,
      this.prisma.productAnnouncement.findMany({ where: { productId }, orderBy: { createdAt: 'desc' }, take: 10 }),
    ]);
    return {
      product: { id: product.id, name: product.name, slug: product.slug, isActive: product.isActive, hasFile: !!product.filePath },
      recipients: recipients.length,
      buyers: buyers[0]?.count ?? 0,
      unsubscribed,
      history: history.map((a) => this.view(a)),
    };
  }

  /**
   * Crée l'annonce et sa liste d'envoi, puis la confie à la file d'attente. Le produit est verrouillé le temps
   * de vérifier qu'aucune annonce n'est en cours ou toute récente (double clic).
   */
  async announce(productId: string, rawMessage?: string) {
    const message = rawMessage?.trim() || null;
    const announcement = await this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({ where: { id: productId, ...PUBLIC_PRODUCT_WHERE }, select: { id: true } });
      if (!product) {
        throw new ConflictException('Le produit doit être en ligne (actif et visible sur le site) pour annoncer sa mise à jour.');
      }
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId} FOR UPDATE`;
      const last = await tx.productAnnouncement.findFirst({ where: { productId }, orderBy: { createdAt: 'desc' } });
      if (last?.status === 'sending') {
        throw new ConflictException('Une annonce pour ce produit est déjà en cours d’envoi.');
      }
      if (last && Date.now() - last.createdAt.getTime() < RESEND_GUARD_MS) {
        throw new ConflictException('Une annonce pour ce produit vient de partir : attendez quelques minutes avant d’en envoyer une autre.');
      }
      const emails = await this.recipients();
      if (emails.length === 0) {
        throw new ConflictException('Aucun client à prévenir pour l’instant.');
      }
      return tx.productAnnouncement.create({
        data: { productId, message, recipients: emails.length, deliveries: { createMany: { data: emails.map((email) => ({ email })) } } },
      });
    });
    await this.queue.add(
      'send',
      { announcementId: announcement.id },
      { jobId: `annonce-${announcement.id}`, attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 100, removeOnFail: 100 },
    );
    this.logger.log(`Annonce de mise à jour du produit ${productId} : ${announcement.recipients} destinataire(s)`);
    return this.view(announcement);
  }

  /**
   * Envoi (file d'attente) : une adresse après l'autre ; un envoi interrompu reprend aux adresses encore
   * « en attente », sans écrire deux fois à la même personne.
   */
  async send(announcementId: string): Promise<void> {
    const announcement = await this.prisma.productAnnouncement.findUnique({ where: { id: announcementId }, include: { product: true } });
    if (!announcement || announcement.status === 'done') return;
    const { product } = announcement;
    const pending = await this.prisma.announcementDelivery.findMany({
      where: { announcementId, status: 'pending' },
      orderBy: { email: 'asc' },
    });
    for (const [index, delivery] of pending.entries()) {
      if (index > 0) await wait(this.sendIntervalMs);
      if (await this.prisma.emailUnsubscribe.findUnique({ where: { email: delivery.email } })) {
        await this.prisma.announcementDelivery.update({ where: { id: delivery.id }, data: { status: 'skipped' } });
        continue;
      }
      const token = unsubscribeToken(this.unsubscribeKey, delivery.email);
      const ok = await this.emailService.sendProductUpdate(delivery.email, {
        productName: product.name,
        version: product.version,
        message: announcement.message,
        productUrl: `${this.storefrontUrl()}/produits/${product.slug}`,
        download: await this.freshDownload(product, delivery.email),
        unsubscribeUrl: `${this.storefrontUrl()}/desabonnement?jeton=${token}`,
        oneClickUnsubscribeUrl: `${this.apiUrl()}/announcements/unsubscribe?jeton=${token}`,
      });
      await this.prisma.announcementDelivery.update({
        where: { id: delivery.id },
        data: ok ? { status: 'sent', sentAt: new Date(), error: null } : { status: 'failed', error: 'Envoi refusé par le serveur d’e-mail' },
      });
    }
    const counts = await this.prisma.announcementDelivery.groupBy({ by: ['status'], where: { announcementId }, _count: { _all: true } });
    const count = (status: string) => counts.find((c) => c.status === status)?._count._all ?? 0;
    await this.prisma.productAnnouncement.update({
      where: { id: announcementId },
      data: { status: 'done', sent: count('sent'), failed: count('failed'), finishedAt: new Date() },
    });
    this.logger.log(`Annonce ${announcementId} terminée : ${count('sent')} envoyée(s), ${count('failed')} échec(s), ${count('skipped')} désinscrit(s)`);
  }

  /**
   * Client qui a déjà le produit (commande payée, article non remboursé) : nouveau lien de téléchargement
   * pour la nouvelle version, avec la durée et le nombre de téléchargements du produit.
   */
  private async freshDownload(product: Product, email: string) {
    if (!product.filePath) return null;
    const item = await this.prisma.orderItem.findFirst({
      where: {
        productId: product.id,
        order: { status: 'paid', buyerEmail: { equals: email, mode: 'insensitive' } },
        OR: [{ dispute: { is: null } }, { dispute: { is: { status: { notIn: ['accepted', 'refunded'] } } } }],
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!item) return null;
    const hours = product.downloadExpiryHours || 72;
    const maxDownloads = product.maxDownloads || 3;
    const token = await this.prisma.downloadToken.create({
      data: { orderItemId: item.id, expiresAt: new Date(Date.now() + hours * 3_600_000), maxDownloads },
    });
    return { url: `${this.storefrontUrl()}/telechargement/${token.token}`, hours, maxDownloads };
  }

  /**
   * Désinscription (lien de l'e-mail, ou bouton « Se désabonner » de Gmail) : immédiate et définitive, pour
   * les annonces de mises à jour comme pour les e-mails automatiques des boutiques.
   */
  async unsubscribe(token: string | undefined) {
    const email = readUnsubscribeToken(this.unsubscribeKey, token);
    if (!email) {
      throw new BadRequestException('Lien de désinscription invalide : utilisez le lien reçu dans l’e-mail.');
    }
    await this.prisma.emailUnsubscribe.upsert({ where: { email }, create: { email }, update: {} });
    this.logger.log(`Désinscription des annonces : ${maskEmail(email)}`);
    return { message: 'Vous ne recevrez plus nos annonces ni les e-mails automatiques des boutiques.', email: maskEmail(email) };
  }
}
