import { Injectable, Logger, NotFoundException, GoneException, ForbiddenException, ConflictException, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@/prisma';
import { FileStorageService } from '../file-storage/file-storage.service';
import { Request } from 'express';
import * as crypto from 'crypto';
import { looksLikePdf, PDF_PROTECTION_MAX_BYTES, pdfProtectionOf, protectPdf, withPdfSlot, type PdfStamp } from './pdf-protection';

/**
 * État d'un lien de téléchargement, affiché au client par la page
 * /telechargement/<jeton> de la boutique quand le lien ne marche pas.
 */
export type DownloadState =
  | 'valide'
  | 'introuvable'
  | 'annule' // lien désactivé, ou commande remboursée / non payée
  | 'expire'
  | 'quota'
  | 'verification' // fichier d'un vendeur en cours d'analyse antivirus
  | 'indisponible'; // fichier absent ou refusé par l'antivirus

export interface DownloadStatus {
  etat: DownloadState;
  produit?: string;
  commande?: string;
  expireLe?: string;
  telechargementsRestants?: number;
  telechargementsMax?: number;
  /** PDF livré avec l'e-mail de l'acheteur en bas de chaque page. */
  filigrane?: boolean;
  /** PDF protégé par un mot de passe à l'ouverture : le numéro de commande. */
  motDePasse?: boolean;
}

/** Livraison d'un fichier : lien signé vers le stockage, ou copie personnalisée envoyée par l'API (PDF protégé). */
export type DownloadDelivery =
  | { kind: 'redirect'; url: string }
  | { kind: 'file'; body: Buffer; fileName: string; contentType: string };

/** Erreur renvoyée aux appels techniques (les navigateurs sont redirigés vers la page explicative). */
const STATE_ERRORS: Record<Exclude<DownloadState, 'valide'>, () => HttpException> = {
  introuvable: () => new NotFoundException('Lien de téléchargement introuvable'),
  annule: () => new GoneException('Ce lien n’est plus valable : la commande a été remboursée ou n’est pas payée'),
  expire: () => new GoneException('Lien expiré'),
  quota: () => new ForbiddenException('Quota de téléchargements atteint'),
  verification: () => new ConflictException('Ce fichier est en cours de vérification. Réessayez dans quelques minutes.'),
  indisponible: () => new NotFoundException('Fichier indisponible'),
};

const tokenInclude = {
  orderItem: {
    include: {
      product: true,
      order: { select: { status: true, orderNumber: true, buyerEmail: true, paidAt: true, createdAt: true } },
    },
  },
} as const;

/** Ce que le calcul de l'état d'un lien lit (jeton, commande, fichier du produit). */
export interface DownloadTokenFacts {
  isActive: boolean;
  expiresAt: Date;
  downloadCount: number;
  maxDownloads: number;
  orderItem: {
    order: { status: string };
    product: { filePath: string | null; storeId: string | null; scanStatus: string | null };
  };
}

/** État d'un lien de téléchargement (aussi affiché dans l'espace client). */
export function downloadState(downloadToken: DownloadTokenFacts | null): DownloadState {
  if (!downloadToken) return 'introuvable';
  // Lien désactivé, ou commande remboursée (ou jamais payée) : il ne sert plus.
  if (!downloadToken.isActive || downloadToken.orderItem.order.status !== 'paid') return 'annule';
  if (downloadToken.expiresAt < new Date()) return 'expire';
  if (downloadToken.downloadCount >= downloadToken.maxDownloads) return 'quota';
  // Fichier d'un vendeur : servi seulement après l'antivirus (un fichier remplacé est réanalysé).
  const product = downloadToken.orderItem.product;
  if (!product.filePath) return 'indisponible';
  if (product.storeId && product.scanStatus !== 'clean') {
    return product.scanStatus === 'pending' ? 'verification' : 'indisponible';
  }
  return 'valide';
}

@Injectable()
export class DownloadsService {
  private readonly logger = new Logger(DownloadsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fileStorageService: FileStorageService,
    private readonly configService: ConfigService,
  ) {}

  private findToken(token: string) {
    // Les jetons sont des UUID : inutile d'interroger la base pour une valeur fantaisiste.
    if (!token || token.length > 64) return Promise.resolve(null);
    return this.prisma.downloadToken.findUnique({ where: { token }, include: tokenInclude });
  }

  private stateOf(downloadToken: Awaited<ReturnType<DownloadsService['findToken']>>): DownloadState {
    return downloadState(downloadToken);
  }

  /** État d'un lien, pour la page explicative de la boutique (aucun téléchargement compté). */
  async status(token: string): Promise<DownloadStatus> {
    const downloadToken = await this.findToken(token);
    const etat = this.stateOf(downloadToken);
    if (!downloadToken) return { etat };
    return {
      etat,
      produit: downloadToken.orderItem.product.name,
      commande: downloadToken.orderItem.order.orderNumber,
      expireLe: downloadToken.expiresAt.toISOString(),
      telechargementsRestants: Math.max(0, downloadToken.maxDownloads - downloadToken.downloadCount),
      telechargementsMax: downloadToken.maxDownloads,
      ...this.protectionFlags(downloadToken.orderItem.product),
    };
  }

  /** Page de la boutique qui explique pourquoi un lien ne marche pas et que faire. */
  errorPageUrl(token: string): string {
    const storefront = this.configService.get<string>('STOREFRONT_URL', 'http://localhost:3001').replace(/\/+$/, '');
    return `${storefront}/telechargement/${encodeURIComponent(token)}`;
  }

  /**
   * Stream a file via download token.
   */
  async streamFile(token: string, req: Request): Promise<DownloadDelivery> {
    const downloadToken = await this.findToken(token);
    const etat = this.stateOf(downloadToken);
    if (etat !== 'valide' || !downloadToken) {
      throw STATE_ERRORS[etat === 'valide' ? 'introuvable' : etat]();
    }

    const ipHash = crypto.createHash('sha256').update(req.ip || '').digest('hex');

    this.logger.log(`Téléchargement initié — Token: ${token}, IP: ${ipHash}, Product: ${downloadToken.orderItem.productId}`);

    // Compté en une seule requête, limite comprise : deux appuis simultanés ne peuvent pas dépasser le quota.
    const counted = await this.prisma.downloadToken.updateMany({
      where: { id: downloadToken.id, downloadCount: { lt: downloadToken.maxDownloads } },
      data: { downloadCount: { increment: 1 } },
    });
    if (counted.count === 0) {
      throw STATE_ERRORS.quota();
    }

    const { product, order } = downloadToken.orderItem;
    const filePath = product.filePath || '';
    const fileName = filePath.split('/').pop() || product.name;

    // PDF protégé : l'acheteur reçoit sa propre copie (filigrane, mot de passe = numéro de commande).
    const protection = pdfProtectionOf(product);
    if (protection.watermark || protection.password) {
      const body = await this.protectedPdf(
        filePath,
        { email: order.buyerEmail, orderNumber: order.orderNumber, date: order.paidAt ?? order.createdAt },
        { watermark: protection.watermark, password: protection.password ? order.orderNumber : null },
      );
      if (body) {
        return { kind: 'file', body, fileName, contentType: 'application/pdf' };
      }
    }

    const url = await this.fileStorageService.getPresignedUrl(
      filePath,
      3600,
      {
        'response-content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'response-content-type': 'application/octet-stream',
      },
    );
    return { kind: 'redirect', url };
  }

  /** Ce que la page du lien annonce au client (filigrane, mot de passe), pour un PDF seulement. */
  private protectionFlags(product: Parameters<typeof pdfProtectionOf>[0]): Pick<DownloadStatus, 'filigrane' | 'motDePasse'> {
    const protection = pdfProtectionOf(product);
    return {
      ...(protection.watermark && { filigrane: true }),
      ...(protection.password && { motDePasse: true }),
    };
  }

  /**
   * Copie personnalisée du PDF, ou null s'il faut livrer le fichier tel quel : trop lourd, pas vraiment
   * un PDF, ou illisible (PDF déjà chiffré, abîmé…). L'acheteur a payé : il reçoit toujours son fichier,
   * et l'anomalie est notée dans le journal.
   */
  private async protectedPdf(
    filePath: string,
    stamp: PdfStamp,
    options: { watermark: boolean; password: string | null },
  ): Promise<Buffer | null> {
    const started = Date.now();
    try {
      return await withPdfSlot(async () => {
        const bytes = await this.fileStorageService.getObjectBytes(filePath, PDF_PROTECTION_MAX_BYTES);
        if (!bytes) {
          this.logger.warn(`PDF livré sans protection : plus de ${PDF_PROTECTION_MAX_BYTES / 1024 / 1024} Mo (${filePath})`);
          return null;
        }
        if (!looksLikePdf(bytes)) {
          this.logger.warn(`PDF livré sans protection : le fichier n'est pas un PDF (${filePath})`);
          return null;
        }
        const body = Buffer.from(await protectPdf(bytes, stamp, options));
        this.logger.log(`PDF personnalisé en ${Date.now() - started} ms (${Math.round(bytes.length / 1024)} Ko)`);
        return body;
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`PDF livré sans protection : ${message} (${filePath})`);
      return null;
    }
  }
}
