import { PDFDocument, PDFFont, PDFPage, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';
import * as crypto from 'crypto';

/**
 * Protection des PDF à la livraison : chaque acheteur reçoit sa propre copie, avec en bas de chaque page
 * « Acheté par <e-mail> — commande <numéro> — <date> » (filigrane) et, si le vendeur l'a choisi, un mot de
 * passe à l'ouverture (le numéro de commande). Les autres fichiers sont livrés tels quels.
 */

/** Au-delà, le PDF part tel quel : le personnaliser demanderait trop de mémoire au serveur. */
export const PDF_PROTECTION_MAX_BYTES = 100 * 1024 * 1024;

/** Copies préparées en même temps au plus ; les suivantes attendent leur tour. */
const MAX_CONCURRENT_JOBS = 2;

export const isPdfPath = (filePath: string | null | undefined): boolean => !!filePath && /\.pdf$/i.test(filePath.trim());

/** Réglages du produit lus pour la livraison. */
export interface PdfProtectionSettings {
  filePath: string | null;
  pdfWatermark: boolean;
  pdfPassword: boolean;
}

/** Ce que la livraison applique au fichier de ce produit (rien pour un fichier qui n'est pas un PDF). */
export function pdfProtectionOf(product: PdfProtectionSettings): { watermark: boolean; password: boolean } {
  const pdf = isPdfPath(product.filePath);
  return { watermark: pdf && product.pdfWatermark, password: pdf && product.pdfPassword };
}

/** Mot de passe d'ouverture du PDF livré pour cette commande, ou null s'il n'y en a pas. */
export function pdfPasswordFor(product: PdfProtectionSettings, orderNumber: string): string | null {
  return pdfProtectionOf(product).password ? orderNumber : null;
}

/** Le fichier commence par l'en-tête d'un PDF (cherché dans le premier kilo-octet, comme les lecteurs). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 1024)).includes('%PDF-');
}

export interface PdfStamp {
  email: string;
  orderNumber: string;
  date: Date;
}

export function watermarkText(stamp: PdfStamp): string {
  const date = stamp.date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Africa/Douala' });
  return `Acheté par ${stamp.email} — commande ${stamp.orderNumber} — ${date}`;
}

/** Les polices standard ne savent pas tout écrire : un caractère inconnu devient « ? » au lieu d'une erreur. */
function encodable(text: string, font: PDFFont): string {
  const known = new Set(font.getCharacterSet());
  return Array.from(text, (char) => (known.has(char.codePointAt(0) ?? 0) ? char : '?')).join('');
}

/**
 * Écrit le filigrane en bas de la page telle qu'on la lit : la zone visible (CropBox) et la rotation de la
 * page sont prises en compte, le texte est centré et rapetissé si la page est étroite.
 */
function stampPage(page: PDFPage, font: PDFFont, text: string): void {
  const { x, y, width, height } = page.getCropBox();
  const angle = (((page.getRotation().angle ?? 0) % 360) + 360) % 360;
  const sideways = angle === 90 || angle === 270;
  const visibleWidth = sideways ? height : width;
  const visibleHeight = sideways ? width : height;
  const margin = Math.max(4, Math.min(12, visibleHeight * 0.02));
  const size = Math.max(3, Math.min(8, (visibleWidth - 2 * margin) / Math.max(1, font.widthOfTextAtSize(text, 1))));
  const textWidth = font.widthOfTextAtSize(text, size);
  const offset = (visibleWidth - textWidth) / 2;

  // Point de départ du texte et rotation, pour que la ligne se lise de gauche à droite en bas de la page affichée.
  const placements: Record<number, { x: number; y: number }> = {
    0: { x: x + offset, y: y + margin },
    90: { x: x + width - margin, y: y + offset },
    180: { x: x + width - offset, y: y + height - margin },
    270: { x: x + margin, y: y + height - offset },
  };
  const at = placements[angle] ?? placements[0];
  page.drawText(text, {
    x: at.x,
    y: at.y,
    size,
    font,
    color: rgb(0.45, 0.45, 0.45),
    opacity: 0.85,
    rotate: degrees(placements[angle] ? angle : 0),
  });
}

/** Copie personnalisée du PDF : filigrane sur chaque page et/ou mot de passe à l'ouverture. */
export async function protectPdf(
  bytes: Uint8Array,
  stamp: PdfStamp,
  options: { watermark: boolean; password: string | null },
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  if (options.watermark) {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const text = encodable(watermarkText(stamp), font);
    for (const page of doc.getPages()) {
      stampPage(page, font, text);
    }
  }
  if (options.password) {
    // AES-128 : lu par tous les lecteurs depuis 2005 (téléphones anciens compris). Impression et copie restent
    // permises à l'acheteur ; la modification du document (donc le retrait du filigrane) ne l'est pas.
    doc.encrypt({
      userPassword: options.password,
      ownerPassword: crypto.randomBytes(24).toString('base64url'),
      algorithm: 'AES-128',
      permissions: {
        printing: 'highResolution',
        copying: true,
        annotating: true,
        fillingForms: true,
        contentAccessibility: true,
        modifying: false,
        documentAssembly: false,
      },
    });
  }
  return doc.save();
}

let running = 0;
const waiting: Array<() => void> = [];

/** Limite le nombre de copies préparées en même temps (chacune garde le PDF entier en mémoire). */
export async function withPdfSlot<T>(job: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT_JOBS) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running += 1;
  }
  try {
    return await job();
  } finally {
    const next = waiting.shift();
    if (next) {
      next(); // la place passe directement à la copie suivante
    } else {
      running -= 1;
    }
  }
}
