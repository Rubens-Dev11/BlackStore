import { Injectable, Logger } from '@nestjs/common';
import { MarketplaceSettings, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma';
import { PUBLIC_PRODUCT_WHERE } from '../products/product-visibility';
import { TrackingQueryDto, UpdatePlatformTrackingDto } from './dto/tracking.dto';

export interface SellerPixels {
  store: string;
  /** Produits demandés qui appartiennent à cette boutique (leurs événements partent vers ses pixels). */
  productIds: string[];
  metaPixelId: string | null;
  tiktokPixelId: string | null;
  googleAnalyticsId: string | null;
}

const STORE_PIXELS_SELECT = {
  slug: true,
  metaPixelId: true,
  tiktokPixelId: true,
  googleAnalyticsId: true,
} satisfies Prisma.StoreSelect;

// Une boutique sans aucun pixel n'est pas renvoyée ; celle d'un vendeur non validé non plus.
const STORE_WITH_PIXELS_WHERE = {
  seller: { status: 'approved' },
  OR: [{ metaPixelId: { not: null } }, { tiktokPixelId: { not: null } }, { googleAnalyticsId: { not: null } }],
} satisfies Prisma.StoreWhereInput;

/**
 * Pixels publicitaires : ceux de BlackStore (toutes les pages de la boutique) et ceux des vendeurs (leur
 * page boutique, leurs fiches produit et leurs ventes seulement). La boutique les charge après l'accord du
 * visiteur ; ce service dit seulement lesquels concernent la page affichée.
 */
@Injectable()
export class TrackingService {
  private readonly logger = new Logger(TrackingService.name);

  constructor(private readonly prisma: PrismaService) {}

  private settings(): Promise<MarketplaceSettings> {
    return this.prisma.marketplaceSettings.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
  }

  async publicConfig(query: TrackingQueryDto) {
    const settings = await this.settings();
    return {
      platform: TrackingService.platformView(settings),
      sellers: await this.sellerPixels(query.store, query.products ?? []),
    };
  }

  async adminConfig() {
    return TrackingService.platformView(await this.settings());
  }

  async updatePlatform(dto: UpdatePlatformTrackingDto) {
    const settings = await this.prisma.marketplaceSettings.upsert({
      where: { id: 'default' },
      create: { id: 'default', ...dto },
      update: dto,
    });
    const active = Object.entries(TrackingService.platformView(settings))
      .filter(([, value]) => value)
      .map(([key]) => key);
    this.logger.log(`Pixels de BlackStore mis à jour : ${active.join(', ') || 'aucun'}`);
    return TrackingService.platformView(settings);
  }

  private async sellerPixels(storeSlug: string | undefined, productIds: string[]): Promise<SellerPixels[]> {
    const byStore = new Map<string, SellerPixels>();
    const entry = (store: { slug: string; metaPixelId: string | null; tiktokPixelId: string | null; googleAnalyticsId: string | null }) => {
      let found = byStore.get(store.slug);
      if (!found) {
        found = { store: store.slug, productIds: [], ...TrackingService.pick(store) };
        byStore.set(store.slug, found);
      }
      return found;
    };

    if (productIds.length > 0) {
      // Seuls les produits visibles dans la boutique comptent (un produit retiré ne déclenche plus rien).
      const products = await this.prisma.product.findMany({
        where: { id: { in: productIds }, ...PUBLIC_PRODUCT_WHERE, store: STORE_WITH_PIXELS_WHERE },
        select: { id: true, store: { select: STORE_PIXELS_SELECT } },
      });
      for (const product of products) {
        if (product.store) entry(product.store).productIds.push(product.id);
      }
    }

    if (storeSlug) {
      const store = await this.prisma.store.findFirst({
        where: { slug: storeSlug, ...STORE_WITH_PIXELS_WHERE },
        select: STORE_PIXELS_SELECT,
      });
      if (store) entry(store);
    }

    return [...byStore.values()];
  }

  private static pick(source: { metaPixelId: string | null; tiktokPixelId: string | null; googleAnalyticsId: string | null }) {
    return {
      metaPixelId: source.metaPixelId,
      tiktokPixelId: source.tiktokPixelId,
      googleAnalyticsId: source.googleAnalyticsId,
    };
  }

  private static platformView(s: MarketplaceSettings) {
    return { ...TrackingService.pick(s), googleTagManagerId: s.googleTagManagerId };
  }
}
