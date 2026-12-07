import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, Promotion, PromotionKind } from '@prisma/client';
import { PrismaService } from '@/prisma';
import { FileStorageService } from '../file-storage/file-storage.service';
import { PUBLIC_PRODUCT_WHERE } from '../products/product-visibility';
import { usedWhere } from '../promo-codes/promo-codes.service';
import { promoLabel } from '../promo-codes/promo-rules';
import { CreatePromotionDto, PromotionQueryDto, UpdatePromotionDto } from './dto/promotion.dto';
import { cleanText, MAX_PROMOTIONS_PER_OWNER, PromotionState, promotionState } from './promotion-rules';

/** Durée de validité des adresses d'images (couverture, logo) renvoyées à la boutique. */
const IMAGE_URL_TTL = 24 * 3600;

const WITH_LINKS = {
  product: { select: { id: true, name: true, slug: true } },
  promoCode: { select: { id: true, code: true, discountType: true, value: true } },
} satisfies Prisma.PromotionInclude;

type PromotionWithLinks = Prisma.PromotionGetPayload<{ include: typeof WITH_LINKS }>;

/** Bannière ou popup telle que la boutique l'affiche. */
export interface PublicPromotion {
  id: string;
  kind: PromotionKind;
  title: string | null;
  message: string;
  buttonLabel: string | null;
  /** Chemin dans la boutique (fiche produit ou page de la boutique), ou null : pas de bouton. */
  href: string | null;
  color: string;
  delaySeconds: number;
  imageUrl: string | null;
  promoCode: { code: string; label: string } | null;
}

/** Champs enregistrés, après vérification. */
interface PromotionFields {
  message?: string;
  title?: string | null;
  buttonLabel?: string | null;
  color?: string;
  delaySeconds?: number;
  isActive?: boolean;
  productId?: string | null;
  promoCodeId?: string | null;
  startsAt?: Date | null;
  endsAt?: Date | null;
}

const NONE = { banner: null, popup: null } as { banner: PublicPromotion | null; popup: PublicPromotion | null };

/**
 * Popups et bannières : un vendeur gère celles de sa boutique (affichées sur sa page et ses fiches
 * produits), l'admin celles de BlackStore (accueil et fiches de ses propres produits). Sur une page, on
 * affiche au plus une bannière et une popup : les plus récentes parmi celles qui sont en cours.
 */
@Injectable()
export class PromotionsService {
  private readonly logger = new Logger(PromotionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fileStorage: FileStorageService,
  ) {}

  // ─────────────────────────────────────────────
  // Boutique (public)
  // ─────────────────────────────────────────────

  async forPage(query: PromotionQueryDto) {
    let owner: { storeId: string | null; storeSlug: string | null; logoKey: string | null };
    if (query.product) {
      const product = await this.prisma.product.findFirst({
        where: { slug: query.product, ...PUBLIC_PRODUCT_WHERE },
        select: { storeId: true, store: { select: { slug: true, logoKey: true } } },
      });
      if (!product) return NONE;
      owner = { storeId: product.storeId, storeSlug: product.store?.slug ?? null, logoKey: product.store?.logoKey ?? null };
    } else if (query.store) {
      const store = await this.prisma.store.findFirst({
        where: { slug: query.store, seller: { status: 'approved' } },
        select: { id: true, slug: true, logoKey: true },
      });
      if (!store) return NONE;
      owner = { storeId: store.id, storeSlug: store.slug, logoKey: store.logoKey };
    } else {
      owner = { storeId: null, storeSlug: null, logoKey: null };
    }

    const now = new Date();
    const current = (kind: PromotionKind) =>
      this.prisma.promotion.findFirst({
        where: {
          storeId: owner.storeId,
          kind,
          isActive: true,
          disabledByAdmin: false,
          AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
        },
        orderBy: { createdAt: 'desc' },
        include: WITH_LINKS,
      });
    const [banner, popup] = await Promise.all([current('banner'), current('popup')]);
    return {
      banner: banner ? await this.publicView(banner, owner) : null,
      popup: popup ? await this.publicView(popup, owner) : null,
    };
  }

  /** Compteur d'ouvertures (popup) ou de clics, seulement pour une annonce en cours d'affichage. */
  async record(id: string, type: 'affichage' | 'clic') {
    const now = new Date();
    await this.prisma.promotion.updateMany({
      where: {
        id,
        isActive: true,
        disabledByAdmin: false,
        ...(type === 'affichage' ? { kind: 'popup' as const } : {}),
        AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
      },
      data: type === 'clic' ? { clicks: { increment: 1 } } : { displays: { increment: 1 } },
    });
  }

  private async publicView(
    p: PromotionWithLinks,
    owner: { storeId: string | null; storeSlug: string | null; logoKey: string | null },
  ): Promise<PublicPromotion> {
    // Le produit mis en avant n'est suivi que s'il est encore en vente.
    const product = p.productId
      ? await this.prisma.product.findFirst({
          where: { id: p.productId, storeId: owner.storeId, ...PUBLIC_PRODUCT_WHERE },
          select: { slug: true, coverImageUrl: true, screenshots: true },
        })
      : null;
    const href = product ? `/produits/${product.slug}` : owner.storeSlug ? `/boutique/${owner.storeSlug}` : null;
    let imageUrl: string | null = null;
    if (p.kind === 'popup') {
      const key = product ? product.coverImageUrl || product.screenshots[0] || null : owner.logoKey;
      imageUrl = key ? await this.fileStorage.getPresignedUrl(key, IMAGE_URL_TTL).catch(() => null) : null;
    }
    return {
      id: p.id,
      kind: p.kind,
      title: p.kind === 'popup' ? p.title : null,
      message: p.message,
      buttonLabel: href ? p.buttonLabel || (product ? 'Voir l’offre' : 'Voir la boutique') : null,
      href,
      color: p.color,
      delaySeconds: p.delaySeconds,
      imageUrl,
      promoCode: await this.usableCode(p),
    };
  }

  /** Le code n'est montré que s'il marche encore : actif, pas expiré, pas épuisé. */
  private async usableCode(p: PromotionWithLinks) {
    if (!p.promoCodeId) return null;
    const code = await this.prisma.promoCode.findFirst({
      where: { id: p.promoCodeId, storeId: p.storeId, isActive: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    });
    if (!code) return null;
    if (code.maxUses !== null && (await this.prisma.order.count({ where: usedWhere(code.id) })) >= code.maxUses) {
      return null;
    }
    return { code: code.code, label: promoLabel(code) };
  }

  // ─────────────────────────────────────────────
  // Gestion (storeId = boutique du vendeur, null = BlackStore)
  // ─────────────────────────────────────────────

  async storeOfSeller(sellerId: string): Promise<{ id: string; name: string; slug: string } | null> {
    return this.prisma.store.findUnique({ where: { sellerId }, select: { id: true, name: true, slug: true } });
  }

  /** Bannières et popups du propriétaire, avec les produits et codes qu'il peut y associer. */
  async list(storeId: string | null) {
    const [promotions, products, promoCodes] = await Promise.all([
      this.prisma.promotion.findMany({ where: { storeId }, orderBy: { createdAt: 'desc' }, include: WITH_LINKS }),
      this.prisma.product.findMany({
        where: { storeId },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
        take: 500,
      }),
      this.prisma.promoCode.findMany({ where: { storeId }, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    const now = Date.now();
    // Parmi celles qui sont en cours, seule la plus récente de chaque sorte est affichée.
    const shown = new Set<PromotionKind>();
    const views = promotions.map((p) => {
      let state: PromotionState = promotionState(p, now);
      if (state === 'active') {
        if (shown.has(p.kind)) state = 'waiting';
        shown.add(p.kind);
      }
      return this.adminView(p, state);
    });
    return {
      promotions: views,
      products: products.map((p) => ({ id: p.id, name: p.name })),
      promoCodes: promoCodes.map((c) => ({ id: c.id, code: c.code, label: promoLabel(c), isActive: c.isActive })),
    };
  }

  async create(storeId: string | null, dto: CreatePromotionDto) {
    if (!dto.message) {
      throw new BadRequestException('Écrivez le message à afficher.');
    }
    if ((await this.prisma.promotion.count({ where: { storeId } })) >= MAX_PROMOTIONS_PER_OWNER) {
      throw new ConflictException(
        `Vous avez déjà ${MAX_PROMOTIONS_PER_OWNER} bannières et popups : supprimez celles qui ne servent plus.`,
      );
    }
    const data = await this.checkedData(storeId, dto.kind, dto, null);
    const created = await this.prisma.promotion.create({
      data: { ...data, storeId, kind: dto.kind, message: data.message ?? dto.message },
    });
    this.logger.log(`${dto.kind === 'popup' ? 'Popup' : 'Bannière'} ${created.id} créée (${storeId ? `boutique ${storeId}` : 'BlackStore'})`);
    return this.findView(storeId, created.id);
  }

  async update(storeId: string | null, id: string, dto: UpdatePromotionDto) {
    const existing = await this.owned(storeId, id);
    if (existing.disabledByAdmin && dto.isActive === true) {
      throw new ConflictException('Cette annonce a été retirée par BlackStore : elle ne peut plus être affichée.');
    }
    const data = await this.checkedData(storeId, existing.kind, dto, existing);
    await this.prisma.promotion.update({ where: { id }, data });
    return this.findView(storeId, id);
  }

  async remove(storeId: string | null, id: string) {
    await this.owned(storeId, id);
    await this.prisma.promotion.delete({ where: { id } });
    return { message: 'Supprimée' };
  }

  // ─────────────────────────────────────────────
  // Modération par l'admin (bannières et popups des vendeurs)
  // ─────────────────────────────────────────────

  async listSellers() {
    const promotions = await this.prisma.promotion.findMany({
      where: { storeId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { ...WITH_LINKS, store: { select: { name: true, slug: true } } },
    });
    const now = Date.now();
    const shown = new Set<string>();
    return promotions.map((p) => {
      let state: PromotionState = promotionState(p, now);
      if (state === 'active') {
        const key = `${p.storeId}|${p.kind}`;
        if (shown.has(key)) state = 'waiting';
        shown.add(key);
      }
      return { ...this.adminView(p, state), store: p.store ? { name: p.store.name, slug: p.store.slug } : null };
    });
  }

  async moderate(id: string, disabledByAdmin: boolean) {
    const promotion = await this.prisma.promotion.findFirst({ where: { id, storeId: { not: null } }, select: { id: true } });
    if (!promotion) {
      throw new NotFoundException('Annonce introuvable');
    }
    await this.prisma.promotion.update({ where: { id }, data: { disabledByAdmin } });
    this.logger.log(`Annonce de vendeur ${id} ${disabledByAdmin ? 'retirée' : 'rétablie'} par l'admin`);
    return (await this.listSellers()).find((p) => p.id === id);
  }

  // ─────────────────────────────────────────────
  // Outils
  // ─────────────────────────────────────────────

  private async findView(storeId: string | null, id: string) {
    return (await this.list(storeId)).promotions.find((p) => p.id === id);
  }

  private adminView(p: PromotionWithLinks, state: PromotionState) {
    return {
      id: p.id,
      kind: p.kind,
      title: p.title,
      message: p.message,
      buttonLabel: p.buttonLabel,
      product: p.product ? { id: p.product.id, name: p.product.name } : null,
      promoCode: p.promoCode ? { id: p.promoCode.id, code: p.promoCode.code, label: promoLabel(p.promoCode) } : null,
      color: p.color,
      delaySeconds: p.delaySeconds,
      startsAt: p.startsAt,
      endsAt: p.endsAt,
      isActive: p.isActive,
      disabledByAdmin: p.disabledByAdmin,
      displays: p.displays,
      clicks: p.clicks,
      state,
      createdAt: p.createdAt,
    };
  }

  private async owned(storeId: string | null, id: string): Promise<Promotion> {
    const promotion = await this.prisma.promotion.findFirst({ where: { id, storeId } });
    if (!promotion) {
      throw new NotFoundException('Bannière ou popup introuvable');
    }
    return promotion;
  }

  /** Vérifie les champs reçus (produit et code du même propriétaire, dates cohérentes) et les nettoie. */
  private async checkedData(
    storeId: string | null,
    kind: PromotionKind,
    dto: UpdatePromotionDto,
    existing: Promotion | null,
  ): Promise<PromotionFields> {
    const data: PromotionFields = {};
    if (dto.message !== undefined) {
      const message = cleanText(dto.message, kind === 'popup');
      if (message.length < 3) throw new BadRequestException('Le message compte au moins 3 caractères.');
      data.message = message;
    }
    if (dto.title !== undefined) data.title = kind === 'popup' && dto.title ? cleanText(dto.title, false) || null : null;
    if (dto.buttonLabel !== undefined) data.buttonLabel = dto.buttonLabel ? cleanText(dto.buttonLabel, false) || null : null;
    if (dto.color !== undefined) data.color = dto.color;
    if (dto.delaySeconds !== undefined) data.delaySeconds = dto.delaySeconds;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    if (dto.productId !== undefined) {
      if (dto.productId && !(await this.prisma.product.findFirst({ where: { id: dto.productId, storeId }, select: { id: true } }))) {
        throw new BadRequestException(storeId ? 'Choisissez un produit de votre boutique.' : 'Choisissez un produit vendu par BlackStore.');
      }
      data.productId = dto.productId;
    }
    if (dto.promoCodeId !== undefined) {
      if (dto.promoCodeId && !(await this.prisma.promoCode.findFirst({ where: { id: dto.promoCodeId, storeId }, select: { id: true } }))) {
        throw new BadRequestException(storeId ? 'Choisissez un code promo de votre boutique.' : 'Choisissez un code promo de BlackStore.');
      }
      data.promoCodeId = dto.promoCodeId;
    }

    const startsAt = dto.startsAt === undefined ? existing?.startsAt ?? null : dto.startsAt ? new Date(dto.startsAt) : null;
    const endsAt = dto.endsAt === undefined ? existing?.endsAt ?? null : dto.endsAt ? new Date(dto.endsAt) : null;
    // Une date de fin passée n'est refusée que si elle change (modifier le texte d'une annonce terminée reste possible).
    if (dto.endsAt && endsAt && endsAt.getTime() <= Date.now() && endsAt.getTime() !== existing?.endsAt?.getTime()) {
      throw new BadRequestException('La date de fin est déjà passée.');
    }
    if (startsAt && endsAt && endsAt.getTime() <= startsAt.getTime()) {
      throw new BadRequestException('La date de fin doit venir après la date de début.');
    }
    if (dto.startsAt !== undefined) data.startsAt = startsAt;
    if (dto.endsAt !== undefined) data.endsAt = endsAt;
    return data;
  }
}
