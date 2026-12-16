import { Injectable, Logger, NotFoundException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, Product, DownloadToken, OrderStatus } from '@prisma/client';
import { PrismaService } from '@/prisma';
import { EmailService } from '../email/email.service';
import { v4 as uuidv4 } from 'uuid';
import { CreateOrderDto } from './dto/create-order.dto';
import { PUBLIC_PRODUCT_WHERE } from '../products/product-visibility';
import { WalletService } from '../wallet/wallet.service';
import { LEGAL_VERSION } from '../legal/legal-version';
import { pdfPasswordFor } from '../downloads/pdf-protection';
import { thankYouOf, thankYouVisible } from '../products/thank-you';
import { IntegrationsService } from '../integrations/integrations.service';
import { PromoCodesService, PromoUnit } from '../promo-codes/promo-codes.service';

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly walletService: WalletService,
    private readonly promoCodesService: PromoCodesService,
    private readonly integrationsService: IntegrationsService,
  ) {}

  async create(createOrderDto: CreateOrderDto) {
    const { items, promoCode, ...orderData } = createOrderDto;

    const products = await this.prisma.product.findMany({
      // Seuls les produits visibles sur le site s'achètent (vendeur validé, fichier vérifié…).
      where: { id: { in: items.map((item) => item.productId) }, ...PUBLIC_PRODUCT_WHERE },
    });

    if (products.length !== items.length) {
      throw new ConflictException('Un ou plusieurs produits sont introuvables ou inactifs');
    }

    // Chaque OrderItem = 1 unité. Si quantity > 1, on crée plusieurs OrderItem.
    const units: PromoUnit[] = [];
    for (const item of items) {
      const product = products.find((p: Product) => p.id === item.productId);
      if (!product) {
        throw new ConflictException(`Produit introuvable : ${item.productId}`);
      }
      for (let i = 0; i < item.quantity; i++) {
        units.push({ productId: item.productId, price: product.price, storeId: product.storeId });
      }
    }

    const orderNumber = await this.freeOrderNumber();

    const order = await this.prisma.$transaction(async (prisma: Prisma.TransactionClient) => {
      // Le code promo est vérifié et compté dans cette transaction : la réduction est déduite du prix
      // payé de chaque article concerné.
      const promo = promoCode?.trim()
        ? await this.promoCodesService.applyToOrder(prisma, promoCode, orderData.customerEmail, units)
        : null;
      const orderItemsData = units.map((unit, i) => {
        const discountAmount = promo?.discounts[i] ?? 0;
        return { productId: unit.productId, priceAtPurchase: unit.price - discountAmount, discountAmount };
      });
      const totalAmount = orderItemsData.reduce((sum, item) => sum + item.priceAtPurchase, 0);
      const discountAmount = orderItemsData.reduce((sum, item) => sum + item.discountAmount, 0);

      const createdOrder = await prisma.order.create({
        data: {
          orderNumber,
          totalAmount,
          status: totalAmount === 0 ? 'paid' : 'pending',
          paidAt: totalAmount === 0 ? new Date() : undefined,
          buyerName: orderData.customerName,
          buyerEmail: orderData.customerEmail,
          buyerPhone: orderData.customerPhone,
          termsVersion: LEGAL_VERSION,
          termsAcceptedAt: new Date(),
          shareContact: orderData.shareContact === true,
          utmSource: orderData.utm_source,
          utmMedium: orderData.utm_medium,
          utmCampaign: orderData.utm_campaign,
          utmContent: orderData.utm_content,
          referrerUrl: orderData.referrer_url,
          promoCodeId: promo?.promoCodeId,
          promoCodeText: promo?.promoCodeText,
          discountAmount,
        },
      });

      await prisma.orderItem.createMany({
        data: orderItemsData.map((item) => ({
          orderId: createdOrder.id,
          productId: item.productId,
          priceAtPurchase: item.priceAtPurchase,
          discountAmount: item.discountAmount,
        })),
      });

      // Generate download tokens for free orders immediately
      if (totalAmount === 0) {
        await this.generateDownloadTokensForOrderItems(prisma, orderItemsData, createdOrder.id);
      }

      return createdOrder;
      // Plusieurs commandes avec le même code attendent leur tour (verrou du code) : on leur laisse le
      // temps d'obtenir une connexion au lieu des 2 secondes par défaut.
    }, { maxWait: 10_000, timeout: 20_000 });

    this.logger.log(`Commande créée : ${order.id} — ${orderNumber}${order.promoCodeText ? ` (code ${order.promoCodeText})` : ''}`);
    // Send purchase emails for free orders (download + confirmation)
    if (order.totalAmount === 0) {
      this.sendPurchaseEmails(order.id).catch((err) => this.logger.error(`sendPurchaseEmails a échoué pour la commande ${order.id}`, err));
      void this.integrationsService.saleCompleted(order.id);
    }
    return this.prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: { include: { product: { select: { id: true, name: true, slug: true } } } } },
    });
  }

  /**
   * Numéro de commande tiré au hasard (BS-2026-12345) parmi ceux qui ne sont pas encore pris : sans cette
   * vérification, un numéro déjà utilisé faisait échouer la commande (« Cet élément existe déjà »).
   */
  private async freeOrderNumber(): Promise<string> {
    for (let attempt = 0; attempt < 50; attempt++) {
      const candidate = `BS-2026-${Math.floor(10000 + Math.random() * 90000)}`;
      const taken = await this.prisma.order.findUnique({ where: { orderNumber: candidate }, select: { id: true } });
      if (!taken) return candidate;
    }
    throw new ServiceUnavailableException('Impossible de créer la commande pour le moment. Réessayez dans un instant.');
  }

  /**
   * Génère les tokens de téléchargement pour les articles de commande
   * Utilise la même logique que dans PaymentsService
   */
  private async generateDownloadTokensForOrderItems(
    prisma: Prisma.TransactionClient,
    orderItemsData: { productId: string; priceAtPurchase: number }[],
    orderId: string,
  ) {
    // Récupérer les produits associés aux order items
    const productIds = [...new Set(orderItemsData.map(item => item.productId))];
    const products = await prisma.product.findMany({
      where: { id: { in: productIds } },
    });

    // Créer un ordreItem pour chaque productId/OrderItem créé
    const orderItems = await prisma.orderItem.findMany({
      where: { orderId },
      include: { product: true },
    });

    // Créer un token de téléchargement pour chaque orderItem
    for (const orderItem of orderItems) {
      const product = orderItem.product;
      const tokenValue = uuidv4();
      const expiresAt = new Date();
      expiresAt.setHours(
        expiresAt.getHours() + (product.downloadExpiryHours || 72),
      );

      await prisma.downloadToken.create({
        data: {
          token: tokenValue,
          orderItemId: orderItem.id,
          expiresAt,
          maxDownloads: product.maxDownloads || 3,
        },
      });
    }
  }

  /**
   * Envoie les emails d'achat (téléchargement et confirmation)
   * Utilisé pour les commandes gratuites et peut être réutilisé
   */
  private async sendPurchaseEmails(orderId: string): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: { include: { product: true } } },
    });

    if (!order) {
      throw new NotFoundException('Commande introuvable');
    }

    const downloadTokens = await this.prisma.downloadToken.findMany({
      where: { orderItem: { orderId: order.id } },
      include: { orderItem: { include: { product: { include: { store: { select: { name: true } } } } } } },
    });

    if (downloadTokens.length === 0) {
      this.logger.warn(`Aucun token de téléchargement trouvé pour la commande ${orderId}`);
      return;
    }

    // Send download email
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
    } catch (error) {
      this.logger.error(`Échec de l'envoi de l'email de téléchargement pour la commande ${orderId}`, error);
    }

    // Send order confirmation email
    try {
      const emailItems = downloadTokens.map((t) => ({
        productName: t.orderItem.product.name,
        token: t.token,
        expiresAt: t.expiresAt,
        maxDownloads: t.maxDownloads,
        pdfPassword: pdfPasswordFor(t.orderItem.product, order.orderNumber),
      }));

      await this.emailService.sendOrderConfirmation({
        buyerName: order.buyerName,
        buyerEmail: order.buyerEmail,
        orderNumber: order.orderNumber,
        items: emailItems,
        totalAmount: Number(order.totalAmount),
        discount: order.promoCodeText ? { code: order.promoCodeText, amount: order.discountAmount } : null,
      });
    } catch (error) {
      this.logger.error(`Échec de l'envoi de l'email de confirmation de commande pour la commande ${orderId}`, error);
    }
  }

  async findAll(query: {
    page?: number;
    limit?: number;
    status?: string;
    dateFrom?: Date;
    dateTo?: Date;
  }) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const { status, dateFrom, dateTo } = query;

    const where: Prisma.OrderWhereInput = {};
    if (status) where.status = status as OrderStatus;
    if (dateFrom || dateTo) {
      where.createdAt = {};
      if (dateFrom) where.createdAt.gte = dateFrom;
      if (dateTo) where.createdAt.lte = dateTo;
    }

    const [data, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: { items: { include: { product: true } } },
      }),
      this.prisma.order.count({ where }),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(id: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: { items: { include: { product: true } } },
    });

    if (!order) {
      throw new NotFoundException('Commande introuvable');
    }

    return order;
  }

  async refund(id: string) {
    const order = await this.findOne(id);

    if (order.status !== 'paid') {
      throw new ConflictException('Seules les commandes payées peuvent être remboursées');
    }

    // Commande remboursée et ventes annulées chez les vendeurs, ensemble.
    return await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const refunded = await tx.order.update({
        where: { id },
        data: { status: 'refunded' },
      });
      await this.walletService.refundOrder(tx, id);
      // Litige en cours sur la commande : le remboursement est accordé ; il reste à noter l'envoi de
      // l'argent dans « Litiges » (référence Mobile Money), ce qui prévient le client.
      await tx.dispute.updateMany({
        where: { orderItem: { orderId: id }, status: { in: ['open', 'review'] } },
        data: { status: 'accepted', decidedAt: new Date(), decisionNote: 'Commande remboursée depuis la page Commandes.' },
      });
      return refunded;
    });
  }

  async resendDownload(id: string) {
    const order = await this.findOne(id);

    if (order.status !== 'paid') {
      throw new ConflictException(
        'Seules les commandes payées peuvent recevoir des liens de téléchargement',
      );
    }

    // Les liens d'un article remboursé (litige accordé) restent coupés.
    const downloadTokens = await this.prisma.downloadToken.findMany({
      where: { orderItem: { orderId: id }, isActive: true },
      include: { orderItem: { include: { product: { include: { store: { select: { name: true } } } } } } },
    });

    if (downloadTokens.length === 0) {
      throw new ConflictException('Aucun lien de téléchargement actif pour cette commande');
    }

    // Renvoyer des liens déjà expirés ou épuisés ne servirait à rien : chaque
    // jeton repart pour sa durée de validité, avec son quota complet.
    const refreshedTokens = await Promise.all(
      downloadTokens.map((token: DownloadToken & { orderItem: { product: Product } }) => {
        const expiresAt = new Date();
        expiresAt.setHours(
          expiresAt.getHours() + (token.orderItem.product.downloadExpiryHours || 72),
        );
        return this.prisma.downloadToken.update({
          where: { id: token.id },
          data: { expiresAt, downloadCount: 0 },
        });
      }),
    );

    await this.emailService.sendDownloadEmail(
      order.buyerEmail,
      order.buyerName,
      refreshedTokens.map((t, i) => ({
        name: downloadTokens[i].orderItem.product.name,
        token: t.token,
        expiresAt: t.expiresAt,
        maxDownloads: t.maxDownloads,
        pdfPassword: pdfPasswordFor(downloadTokens[i].orderItem.product, order.orderNumber),
        thankYou: thankYouOf(downloadTokens[i].orderItem.product),
      })),
    );

    this.logger.log(`Liens de téléchargement renvoyés pour la commande : ${order.id}`);
    return { success: true };
  }

  async findByNumberPublic(orderNumber: string, email: string) {
    const order = await this.prisma.order.findFirst({
      where: {
        orderNumber,
        buyerEmail: { equals: email.trim(), mode: 'insensitive' },
      },
      include: {
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                slug: true,
                coverImageUrl: true,
                thankYouMessage: true,
                thankYouButtonLabel: true,
                thankYouButtonUrl: true,
                store: { select: { name: true } },
              },
            },
            dispute: { select: { status: true } },
            downloadTokens: {
              where: { isActive: true },
              select: {
                token: true,
                downloadCount: true,
                maxDownloads: true,
                expiresAt: true,
                isActive: true,
              },
            },
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException(
        'Commande introuvable. Vérifiez le numéro et l\'adresse email.',
      );
    }

    return {
      ...order,
      items: order.items.map(({ product, dispute, ...item }) => ({
        ...item,
        product: { id: product.id, name: product.name, slug: product.slug, coverImageUrl: product.coverImageUrl },
        thankYou: thankYouVisible(order.status, dispute?.status) ? thankYouOf(product) : null,
      })),
    };
  }

  async exportCsv(): Promise<string> {
    const orders = await this.prisma.order.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        orderNumber: true,
        buyerName: true,
        buyerEmail: true,
        buyerPhone: true,
        totalAmount: true,
        promoCodeText: true,
        discountAmount: true,
        status: true,
        paymentMethod: true,
        createdAt: true,
      },
    });

    const headers = [
      'Numéro',
      'Acheteur',
      'Email',
      'Téléphone',
      'Montant (FCFA)',
      'Code promo',
      'Réduction (FCFA)',
      'Statut',
      'Méthode paiement',
      'Date',
    ];

    const rows = orders.map((order) =>
      [
        order.orderNumber,
        order.buyerName,
        order.buyerEmail,
        order.buyerPhone ?? '',
        order.totalAmount,
        order.promoCodeText ?? '',
        order.discountAmount,
        order.status,
        order.paymentMethod ?? '—',
        order.createdAt.toISOString(),
      ]
        .map((field) => this.escapeCsvField(field))
        .join(','),
    );

    this.logger.log(`Export CSV commandes — ${orders.length} ligne(s)`);

    return [headers.join(','), ...rows].join('\n');
  }

  private escapeCsvField(value: string | number | null | undefined): string {
    if (value === null || value === undefined) {
      return '';
    }
    const str = String(value);
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }
}
