import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as fs from 'fs';
import { PrismaService } from '@/prisma';
import { detectImageType } from '../file-storage/image-type';
import { FileStorageService } from '../file-storage/file-storage.service';
import { EmailService } from '../email/email.service';
import { ProductsService } from '../products/products.service';
import { PUBLIC_PRODUCT_WHERE, plainTextToHtml } from '../products/product-visibility';
import { AdminProductReviewService } from '../seller-products/admin-product-review.service';
import { SELLER_FILE_EXTENSIONS, SELLER_FILE_FORMATS_MESSAGE, decodeUploadName, fileExtension, safeFileName } from '../seller-products/seller-files';
import { SellersService } from '../sellers/sellers.service';
import { DAY_MS, MAX_AGENT_DRAFTS, SellerStep, productWarnings, sellerStep, startOfDayInDouala } from './agent-rules';
import { CreateAgentProductDto } from './dto/agents.dto';

/** Un vendeur bloqué depuis plus longtemps a sans doute renoncé : les agents ne le suivent plus. */
const FOLLOW_DAYS = 60;
const LIST_MAX = 50;

/** Ce que les agents peuvent lire et faire : voir agent-rules.ts. */
@Injectable()
export class AgentsService {
  private readonly logger = new Logger(AgentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly fileStorage: FileStorageService,
    private readonly email: EmailService,
    private readonly products: ProductsService,
    private readonly productReviews: AdminProductReviewService,
    private readonly sellers: SellersService,
  ) {}

  private url(key: 'STOREFRONT_URL' | 'SELLER_APP_URL', fallback: string) {
    return this.configService.get<string>(key, fallback).replace(/\/+$/, '');
  }

  // ─────────────────────────────────────────────
  // Lecture
  // ─────────────────────────────────────────────

  /** Photo de la boutique pour tous les agents : aucun e-mail, téléphone, message de client ni pièce d'identité. */
  async state() {
    const [sellers, products, reports, clients, finance, categories] = await Promise.all([
      this.sellersState(),
      this.productsState(),
      this.reportsState(),
      this.clientsState(),
      this.financeState(),
      this.prisma.category.findMany({ select: { slug: true, name: true }, orderBy: { name: 'asc' } }),
    ]);
    return { date: new Date(), vendeurs: sellers, produits: products, ...reports, clients, finance, categories };
  }

  private async sellersState() {
    const [total, approved, toReview, identityChecks, candidates] = await Promise.all([
      this.prisma.seller.count(),
      this.prisma.seller.count({ where: { status: 'approved' } }),
      this.prisma.seller.findMany({
        where: { status: 'pending' },
        orderBy: { createdAt: 'asc' },
        take: LIST_MAX,
        select: { id: true, firstName: true, emailVerifiedAt: true, createdAt: true, store: { select: { name: true } } },
      }),
      this.prisma.identityCheck.count({ where: { status: 'pending' } }),
      this.approvedSellers({ statusChangedAt: { gte: new Date(Date.now() - FOLLOW_DAYS * DAY_MS) } }),
    ]);
    return {
      total,
      valides: approved,
      aValider: toReview.map((s) => ({
        id: s.id,
        prenom: s.firstName,
        boutique: s.store?.name ?? null,
        emailConfirme: !!s.emailVerifiedAt,
        inscritLe: s.createdAt,
      })),
      identitesAControler: identityChecks,
      aAccompagner: candidates.flatMap((s) => {
        const step = this.stepOf(s);
        return step ? [{ id: s.id, prenom: s.firstName, boutique: s.store?.name ?? null, etape: step.step, depuis: step.since, messagesEnvoyes: s.agentNotices.map((n) => n.kind) }] : [];
      }).slice(0, LIST_MAX),
    };
  }

  private approvedSellers(where: Prisma.SellerWhereInput) {
    return this.prisma.seller.findMany({
      where: { status: 'approved', ...where },
      orderBy: { statusChangedAt: 'desc' },
      take: 500,
      select: {
        id: true,
        email: true,
        firstName: true,
        createdAt: true,
        statusChangedAt: true,
        agentNotices: { select: { kind: true } },
        store: { select: { name: true, createdAt: true, products: { select: { reviewStatus: true, updatedAt: true } } } },
      },
    });
  }

  private stepOf(seller: Awaited<ReturnType<AgentsService['approvedSellers']>>[number]) {
    return sellerStep({ approvedAt: seller.statusChangedAt ?? seller.createdAt, store: seller.store });
  }

  private async productsState() {
    const weekAgo = new Date(Date.now() - 7 * DAY_MS);
    const storefront = this.url('STOREFRONT_URL', 'http://localhost:3001');
    const select = {
      id: true,
      name: true,
      slug: true,
      shortDescription: true,
      price: true,
      createdAt: true,
      reviewedAt: true,
      store: { select: { name: true } },
    } satisfies Prisma.ProductSelect;
    const [onSale, pending, recent, drafts] = await Promise.all([
      this.prisma.product.count({ where: PUBLIC_PRODUCT_WHERE }),
      this.prisma.product.findMany({
        where: { storeId: { not: null }, reviewStatus: 'pending' },
        orderBy: { submittedAt: 'asc' },
        take: LIST_MAX,
        select: { ...select, storeId: true, description: true, coverImageUrl: true, fileHash: true, fileSizeMb: true, scanStatus: true, submittedAt: true },
      }),
      this.prisma.product.findMany({
        where: { AND: [PUBLIC_PRODUCT_WHERE, { OR: [{ reviewedAt: { gte: weekAgo } }, { reviewedAt: null, createdAt: { gte: weekAgo } }] }] },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select,
      }),
      this.prisma.product.findMany({
        where: { agentDraft: true },
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true, price: true, filePath: true, coverImageUrl: true, createdAt: true },
      }),
    ]);
    const toReview = await Promise.all(
      pending.map(async (p) => {
        const [sameFile, sameName] = await Promise.all([
          p.fileHash ? this.prisma.product.findFirst({ where: { id: { not: p.id }, fileHash: p.fileHash }, select: { name: true } }) : null,
          this.prisma.product.findFirst({
            where: { id: { not: p.id }, OR: [{ storeId: null }, { storeId: { not: p.storeId } }], name: { equals: p.name, mode: 'insensitive' } },
            select: { name: true },
          }),
        ]);
        return {
          id: p.id,
          nom: p.name,
          resume: p.shortDescription,
          prix: p.price,
          boutique: p.store?.name ?? null,
          soumisLe: p.submittedAt ?? p.createdAt,
          antivirus: p.scanStatus,
          tailleMo: p.fileSizeMb === null ? null : Number(p.fileSizeMb),
          aVerifier: productWarnings({
            name: p.name,
            shortDescription: p.shortDescription,
            description: p.description,
            price: p.price,
            hasCover: !!p.coverImageUrl,
            sameFileAs: sameFile?.name ?? null,
            sameNameAs: sameName?.name ?? null,
          }),
        };
      }),
    );
    return {
      enVente: onSale,
      aValider: toReview,
      nouveaux: recent.map((p) => ({
        id: p.id,
        nom: p.name,
        resume: p.shortDescription,
        prix: p.price,
        boutique: p.store?.name ?? 'BlackStore',
        adresse: `${storefront}/produits/${p.slug}`,
        depuis: p.reviewedAt ?? p.createdAt,
      })),
      brouillonsAgents: drafts.map((p) => ({ id: p.id, nom: p.name, prix: p.price, fichier: !!p.filePath, couverture: !!p.coverImageUrl, deposeLe: p.createdAt })),
    };
  }

  private async reportsState() {
    const [reports, reviews] = await Promise.all([
      this.prisma.productReport.findMany({
        where: { status: 'open' },
        orderBy: { createdAt: 'asc' },
        take: LIST_MAX,
        select: { id: true, reason: true, createdAt: true, product: { select: { name: true, store: { select: { name: true } } } } },
      }),
      this.prisma.review.count({ where: { isApproved: false } }),
    ]);
    return {
      signalements: reports.map((r) => ({ id: r.id, motif: r.reason, produit: r.product.name, boutique: r.product.store?.name ?? 'BlackStore', recuLe: r.createdAt })),
      avisAValider: reviews,
    };
  }

  private async clientsState() {
    const [messages, disputes] = await Promise.all([
      this.prisma.supportRequest.findMany({
        where: { status: 'open' },
        orderBy: { createdAt: 'asc' },
        take: LIST_MAX,
        select: { id: true, topic: true, orderNumber: true, createdAt: true },
      }),
      this.prisma.dispute.findMany({
        where: { status: { in: ['open', 'review', 'accepted'] } },
        orderBy: { createdAt: 'asc' },
        take: LIST_MAX,
        select: {
          reference: true,
          reason: true,
          status: true,
          sellerDeadline: true,
          sellerAcceptsRefund: true,
          createdAt: true,
          orderItem: { select: { priceAtPurchase: true, product: { select: { name: true } } } },
        },
      }),
    ]);
    return {
      messages: messages.map((m) => ({ id: m.id, sujet: m.topic, avecCommande: !!m.orderNumber, recuLe: m.createdAt })),
      litiges: disputes.map((d) => ({
        reference: d.reference,
        motif: d.reason,
        statut: d.status,
        produit: d.orderItem.product.name,
        montant: d.orderItem.priceAtPurchase,
        ouvertLe: d.createdAt,
        reponseVendeurAvant: d.sellerDeadline,
        vendeurAccepte: d.sellerAcceptsRefund,
      })),
    };
  }

  private async financeState() {
    const now = new Date();
    const today = startOfDayInDouala(now);
    const day = (n: number) => new Date(today.getTime() - n * DAY_MS);
    const sales = async (from: Date, to: Date) => {
      const r = await this.prisma.order.aggregate({ where: { status: 'paid', paidAt: { gte: from, lt: to }, totalAmount: { gt: 0 } }, _count: true, _sum: { totalAmount: true } });
      return { ventes: r._count, montant: r._sum.totalAmount ?? 0 };
    };
    const [yesterday, week, previousWeek, commissions, balances, withdrawals, oldest, failed, running, duplicates, refunds, settings] = await Promise.all([
      sales(day(1), today),
      sales(day(7), today),
      sales(day(14), day(7)),
      this.prisma.walletEntry.aggregate({ where: { type: { in: ['sale', 'refund'] }, createdAt: { gte: day(7), lt: today } }, _sum: { commission: true } }),
      this.prisma.walletEntry.aggregate({ _sum: { amount: true } }),
      this.prisma.withdrawal.aggregate({ where: { status: 'pending' }, _count: true, _sum: { amount: true } }),
      this.prisma.withdrawal.findFirst({ where: { status: 'pending' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      this.prisma.payout.count({ where: { status: 'failed', updatedAt: { gte: day(1) } } }),
      this.prisma.payout.count({ where: { status: { in: ['sending', 'pending'] }, createdAt: { lt: new Date(now.getTime() - 3600_000) } } }),
      this.prisma.paymentAttempt.count({ where: { status: 'duplicate', updatedAt: { gte: day(30) } } }),
      this.prisma.dispute.count({ where: { status: 'accepted' } }),
      this.prisma.marketplaceSettings.findUnique({ where: { id: 'default' }, select: { autoPayouts: true, autoPayoutsPausedAt: true, autoPayoutsPausedReason: true } }),
    ]);
    // Somme des soldes négatifs : un vendeur ne doit jamais devoir de l'argent sans remboursement récent.
    const negative = await this.prisma.walletEntry.groupBy({ by: ['sellerId'], _sum: { amount: true }, having: { amount: { _sum: { lt: 0 } } } });
    return {
      hier: yesterday,
      semaine: week,
      semainePrecedente: previousWeek,
      commissionsSemaine: commissions._sum.commission ?? 0,
      duAuxVendeurs: balances._sum.amount ?? 0,
      soldesNegatifs: negative.length,
      retraitsAEnvoyer: { nombre: withdrawals._count, montant: withdrawals._sum.amount ?? 0, plusAncien: oldest?.createdAt ?? null },
      envoisEchoues: failed,
      envoisBloques: running,
      paiementsEnDouble: duplicates,
      remboursementsAEnvoyer: refunds,
      envoiAutomatique: !settings?.autoPayouts ? 'arrete' : settings.autoPayoutsPausedAt ? 'en_pause' : 'actif',
      motifPause: settings?.autoPayoutsPausedAt ? settings.autoPayoutsPausedReason : null,
    };
  }

  // ─────────────────────────────────────────────
  // Décisions de l'administrateur, transmises par l'agent « Atlas »
  // ─────────────────────────────────────────────

  /** Valide un vendeur en attente. Un refus ou une suspension se décide dans l'espace admin. */
  async approveSeller(sellerId: string) {
    const seller = await this.prisma.seller.findUnique({ where: { id: sellerId }, select: { status: true, emailVerifiedAt: true } });
    if (!seller) throw new NotFoundException('Vendeur introuvable.');
    if (seller.status !== 'pending') throw new ConflictException('Ce vendeur n’est plus en attente.');
    if (!seller.emailVerifiedAt) throw new ConflictException('Ce vendeur n’a pas confirmé son adresse e-mail.');
    await this.sellers.setStatus(sellerId, 'approved');
    this.logger.log(`Vendeur ${sellerId} validé par l'administrateur, depuis l'agent`);
    return { valide: true };
  }

  /** Valide un produit de vendeur en attente (l'antivirus doit l'avoir accepté). Un refus demande un motif : espace admin. */
  async approveProduct(productId: string) {
    const product = await this.prisma.product.findFirst({ where: { id: productId, storeId: { not: null } }, select: { reviewStatus: true } });
    if (!product) throw new NotFoundException('Produit introuvable.');
    if (product.reviewStatus !== 'pending') throw new ConflictException('Ce produit n’est plus en attente.');
    await this.productReviews.review(productId, 'approve');
    return { valide: true };
  }

  // ─────────────────────────────────────────────
  // Mentor : accompagnement des vendeurs
  // ─────────────────────────────────────────────

  /** Un e-mail par sujet et par vendeur, jamais deux fois, et seulement s'il en est vraiment à cette étape. */
  async messageSeller(sellerId: string, kind: SellerStep) {
    const [seller] = await this.approvedSellers({ id: sellerId });
    if (!seller) throw new NotFoundException('Vendeur introuvable ou pas encore validé.');
    if (this.stepOf(seller)?.step !== kind) throw new ConflictException('Ce vendeur n’en est plus à cette étape.');
    try {
      await this.prisma.agentNotice.create({ data: { sellerId, kind } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Ce message a déjà été envoyé à ce vendeur.');
      }
      throw error;
    }
    await this.email.sendSellerStep(seller.email, seller.firstName, kind);
    return { envoye: true };
  }

  // ─────────────────────────────────────────────
  // Forge : produits de BlackStore
  // ─────────────────────────────────────────────

  /** Brouillon invisible sur le site ; il n'est mis en vente qu'après l'accord de l'administrateur. */
  async createDraft(dto: CreateAgentProductDto) {
    if ((await this.prisma.product.count({ where: { agentDraft: true } })) >= MAX_AGENT_DRAFTS) {
      throw new ConflictException(`${MAX_AGENT_DRAFTS} brouillons d’agents attendent déjà : mettez-les en vente ou supprimez-les.`);
    }
    const category = await this.prisma.category.findUnique({ where: { slug: dto.category }, select: { id: true } });
    if (!category) throw new BadRequestException('Catégorie inconnue.');
    const product = await this.products.create({
      name: dto.name,
      shortDescription: dto.shortDescription,
      // La fiche produit affiche du HTML : le texte de l'agent est échappé.
      description: plainTextToHtml(dto.description) ?? '',
      price: dto.price,
      categoryId: category.id,
      platform: 'multiplatform',
      tags: dto.tags,
      seoTitle: dto.seoTitle,
      seoDescription: dto.seoDescription,
    });
    await this.prisma.product.update({ where: { id: product.id }, data: { agentDraft: true, isActive: false } });
    this.logger.log(`Brouillon déposé par un agent : ${product.slug}`);
    return { id: product.id, nom: product.name, adresse: `${this.url('STOREFRONT_URL', 'http://localhost:3001')}/produits/${product.slug}` };
  }

  private async draft(productId: string) {
    const product = await this.prisma.product.findFirst({ where: { id: productId, agentDraft: true, isActive: false, storeId: null } });
    if (!product) throw new NotFoundException('Brouillon d’agent introuvable : un produit déjà en vente se modifie dans l’espace admin.');
    return product;
  }

  /** Brouillon refusé par l'administrateur : jamais visible ni vendu, il est effacé avec ses fichiers. */
  async removeDraft(productId: string) {
    const product = await this.draft(productId);
    if ((await this.prisma.orderItem.count({ where: { productId } })) > 0) throw new ConflictException('Ce produit a déjà été vendu.');
    await this.prisma.product.delete({ where: { id: product.id } });
    await Promise.all([product.filePath, product.coverImageUrl].filter((key): key is string => !!key).map((key) => this.fileStorage.removeObject(key)));
    this.logger.log(`Brouillon d'agent supprimé : ${product.slug}`);
    return { supprime: true };
  }

  /** Fichier vendu, reçu sur le disque ; le fichier temporaire est toujours supprimé. */
  async uploadFile(productId: string, file?: Express.Multer.File) {
    try {
      if (!file) throw new BadRequestException('Aucun fichier reçu.');
      const product = await this.draft(productId);
      const originalName = decodeUploadName(file.originalname);
      if (!SELLER_FILE_EXTENSIONS.has(fileExtension(originalName))) throw new BadRequestException(SELLER_FILE_FORMATS_MESSAGE);
      if (file.size === 0) throw new BadRequestException('Le fichier est vide.');
      const { objectKey, sha256, sizeBytes } = await this.fileStorage.uploadProductFileFromDisk(file.path, product.id, safeFileName(originalName));
      await this.prisma.product.update({
        where: { id: product.id },
        data: { filePath: objectKey, fileHash: sha256, fileSizeMb: Math.max(0.01, Math.round((sizeBytes / 1024 / 1024) * 100) / 100) },
      });
      if (product.filePath && product.filePath !== objectKey) await this.fileStorage.removeObject(product.filePath);
      return { fichier: safeFileName(originalName), octets: sizeBytes };
    } finally {
      if (file?.path) await fs.promises.unlink(file.path).catch(() => undefined);
    }
  }

  async uploadCover(productId: string, file?: Express.Multer.File) {
    const type = file && detectImageType(file.buffer);
    if (!file || !type) throw new BadRequestException('La couverture est une image JPG, PNG ou WebP.');
    const product = await this.draft(productId);
    const key = await this.fileStorage.uploadCoverImage(file.buffer, product.id, type);
    await this.prisma.product.update({ where: { id: product.id }, data: { coverImageUrl: key } });
    if (product.coverImageUrl && product.coverImageUrl !== key) await this.fileStorage.removeObject(product.coverImageUrl);
    return { couverture: true };
  }

  /** Après l'accord de l'administrateur : le produit devient visible et les agents ne peuvent plus le modifier. */
  async publishDraft(productId: string) {
    const product = await this.draft(productId);
    if (!product.filePath) throw new ConflictException('Déposez d’abord le fichier du produit.');
    if (!product.coverImageUrl) throw new ConflictException('Déposez d’abord l’image de couverture.');
    await this.prisma.product.update({ where: { id: product.id }, data: { isActive: true, agentDraft: false } });
    this.logger.log(`Produit d'agent mis en vente : ${product.slug}`);
    return { enVente: true, adresse: `${this.url('STOREFRONT_URL', 'http://localhost:3001')}/produits/${product.slug}` };
  }
}
