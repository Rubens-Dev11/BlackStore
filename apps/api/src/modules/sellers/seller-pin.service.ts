import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash, createHmac } from 'crypto';
import { PrismaService } from '@/prisma';
import { EmailService } from '../email/email.service';
import { SellersService } from './sellers.service';
import { securityHoldUntil } from '../payouts/payout-rules';

/** Nombre d'erreurs d'affilée avant le blocage, et durée du blocage. */
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCK_MINUTES = 30;
const PIN_RESET_TTL_MS = 3600 * 1000;
const PIN_FORMAT = /^\d{6}$/;

/**
 * Codes refusés car trop faciles à deviner : un seul chiffre répété (000000), suites (123456, 987654,
 * 567890…) et motifs répétés (121212, 123123).
 */
export function isWeakPin(pin: string): boolean {
  return (
    /^(\d)\1+$/.test(pin) ||
    '01234567890'.includes(pin) ||
    '09876543210'.includes(pin) ||
    /^(\d\d)\1\1$/.test(pin) ||
    /^(\d{3})\1$/.test(pin)
  );
}

const lockedMessage = (until: Date) =>
  `Code PIN bloqué après ${PIN_MAX_ATTEMPTS} erreurs, jusqu'à ${until.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Douala',
  })}. Vous l'avez oublié ? Choisissez-en un nouveau depuis « Mon compte ».`;

/**
 * Code PIN des vendeurs (6 chiffres) : demandé pour retirer de l'argent et pour créer une clé d'API, même
 * avec une session ouverte. Il se crée avec le mot de passe, se change avec l'ancien code, et se remplace
 * après un oubli par un lien reçu par e-mail plus le mot de passe. Après 5 erreurs d'affilée, il est bloqué
 * 30 minutes et le vendeur est prévenu par e-mail. Seule une empreinte bcrypt d'un HMAC du code est gardée :
 * la clé du HMAC est tirée de JWT_SECRET, une copie de la base ne suffit donc pas pour essayer le million de
 * codes possibles.
 */
@Injectable()
export class SellerPinService {
  private readonly logger = new Logger(SellerPinService.name);
  private readonly pepper: Buffer;
  private readonly rounds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sellers: SellersService,
    private readonly emailService: EmailService,
    configService: ConfigService,
  ) {
    this.pepper = createHash('sha256').update(`seller-pin:${configService.get<string>('JWT_SECRET') ?? ''}`).digest();
    this.rounds = Number(configService.get('BCRYPT_SALT_ROUNDS')) || 12;
  }

  private digest(pin: string): string {
    return createHmac('sha256', this.pepper).update(pin).digest('hex');
  }

  private hash(pin: string): Promise<string> {
    return bcrypt.hash(this.digest(pin), this.rounds);
  }

  private static assertValid(pin: string, label = 'Le code PIN') {
    if (!PIN_FORMAT.test(pin)) {
      throw new BadRequestException(`${label} doit faire exactement 6 chiffres.`);
    }
    if (isWeakPin(pin)) {
      throw new BadRequestException(`${label} est trop facile à deviner (chiffres répétés ou qui se suivent) : choisissez-en un autre.`);
    }
  }

  private async passwordOk(password: string, passwordHash: string): Promise<void> {
    // 400 et non 401 : côté application, un 401 déclenche le rafraîchissement de session.
    if (!(await bcrypt.compare(password, passwordHash))) {
      throw new BadRequestException('Mot de passe incorrect');
    }
  }

  private notify(email: string, firstName: string, kind: 'created' | 'changed' | 'reset') {
    void this.emailService.sendSellerPinChanged(email, firstName, kind).catch(() => undefined);
  }

  /** Premier code PIN : le mot de passe du compte est demandé. */
  async create(sellerId: string, password: string, pin: string) {
    const seller = await this.prisma.seller.findUnique({ where: { id: sellerId } });
    if (!seller) throw new NotFoundException('Compte vendeur introuvable');
    if (seller.pinHash) {
      throw new ConflictException('Vous avez déjà un code PIN : changez-le, ou choisissez-en un nouveau avec « Code PIN oublié ».');
    }
    await this.passwordOk(password, seller.passwordHash);
    SellerPinService.assertValid(pin);
    // Conditionnel : deux envois simultanés ne créent qu'un code.
    const { count } = await this.prisma.seller.updateMany({
      where: { id: sellerId, pinHash: null },
      data: { pinHash: await this.hash(pin), pinSetAt: new Date(), pinFailedAttempts: 0, pinLockedUntil: null },
    });
    if (count === 0) throw new ConflictException('Vous avez déjà un code PIN.');
    this.logger.log(`Code PIN créé : ${seller.email}`);
    this.notify(seller.email, seller.firstName, 'created');
    return { message: 'Code PIN créé' };
  }

  /** Nouveau code : l'actuel est demandé (une erreur compte comme un essai). */
  async change(sellerId: string, currentPin: string, newPin: string) {
    SellerPinService.assertValid(newPin, 'Le nouveau code PIN');
    await this.verify(sellerId, currentPin);
    if (newPin === currentPin) {
      throw new BadRequestException("Le nouveau code PIN doit être différent de l'actuel.");
    }
    const seller = await this.prisma.seller.update({
      where: { id: sellerId },
      // Par sécurité, les retraits automatiques attendent 24 heures après un changement de code.
      data: { pinHash: await this.hash(newPin), pinSetAt: new Date(), pinFailedAttempts: 0, pinLockedUntil: null, payoutsHeldUntil: securityHoldUntil() },
    });
    this.logger.log(`Code PIN changé : ${seller.email}`);
    this.notify(seller.email, seller.firstName, 'changed');
    return { message: 'Code PIN changé' };
  }

  /** Code oublié : un lien valable 1 heure est envoyé à l'adresse du compte. */
  async forgot(sellerId: string) {
    const seller = await this.prisma.seller.findUnique({ where: { id: sellerId } });
    if (!seller) throw new NotFoundException('Compte vendeur introuvable');
    if (!seller.pinHash) {
      throw new BadRequestException("Vous n'avez pas encore de code PIN : créez-le avec votre mot de passe.");
    }
    const token = await this.sellers.issueToken(seller.id, 'pin_reset', PIN_RESET_TTL_MS);
    await this.emailService.sendSellerPinReset(seller.email, seller.firstName, this.sellers.appLink('/vendeur/nouveau-code-pin', token));
    return { message: `Un lien pour choisir un nouveau code PIN vient d'être envoyé à ${seller.email}. Il est valable 1 heure.` };
  }

  /** Nouveau code après un oubli : lien reçu par e-mail ET mot de passe du compte. */
  async reset(token: string, password: string, pin: string) {
    SellerPinService.assertValid(pin);
    const seller = await this.sellers.consumeToken(token, 'pin_reset', async (owner) => {
      if (owner.status === 'suspended') throw new ForbiddenException('Ce compte vendeur est suspendu.');
      await this.passwordOk(password, owner.passwordHash);
    });
    await this.prisma.seller.update({
      where: { id: seller.id },
      data: { pinHash: await this.hash(pin), pinSetAt: new Date(), pinFailedAttempts: 0, pinLockedUntil: null, payoutsHeldUntil: securityHoldUntil() },
    });
    this.logger.log(`Code PIN remplacé après un oubli : ${seller.email}`);
    this.notify(seller.email, seller.firstName, 'reset');
    return { message: 'Nouveau code PIN enregistré.' };
  }

  /**
   * Vérifie le code avant une opération sensible. Refus : 403 `PIN_NOT_SET` (pas encore de code),
   * 400 `PIN_REQUIRED` (code absent ou mal formé, sans compter d'essai), 400 `PIN_INCORRECT`
   * (essais restants dans le message), 403 `PIN_LOCKED`.
   */
  async verify(sellerId: string, pin: string | null | undefined): Promise<void> {
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      select: { id: true, email: true, firstName: true, pinHash: true, pinLockedUntil: true },
    });
    if (!seller) throw new NotFoundException('Compte vendeur introuvable');
    if (!seller.pinHash) {
      throw new ForbiddenException({
        message: 'Créez d’abord votre code PIN dans « Mon compte » : il protège vos retraits et vos clés d’API.',
        code: 'PIN_NOT_SET',
      });
    }
    if (seller.pinLockedUntil && seller.pinLockedUntil > new Date()) {
      throw new ForbiddenException({ message: lockedMessage(seller.pinLockedUntil), code: 'PIN_LOCKED' });
    }
    if (typeof pin !== 'string' || !PIN_FORMAT.test(pin)) {
      throw new BadRequestException({ message: 'Saisissez votre code PIN (6 chiffres).', code: 'PIN_REQUIRED' });
    }
    if (seller.pinLockedUntil) {
      // Blocage terminé : nouvelle série d'essais (une seule demande remet le compteur à zéro).
      await this.prisma.seller.updateMany({
        where: { id: seller.id, pinLockedUntil: seller.pinLockedUntil },
        data: { pinLockedUntil: null, pinFailedAttempts: 0 },
      });
    }

    // L'essai est compté AVANT la comparaison : des demandes envoyées en même temps ne donnent pas plus
    // de 5 essais par blocage.
    const { pinFailedAttempts: attempt } = await this.prisma.seller.update({
      where: { id: seller.id },
      data: { pinFailedAttempts: { increment: 1 } },
      select: { pinFailedAttempts: true },
    });
    if (attempt > PIN_MAX_ATTEMPTS) {
      // Les 5 essais sont déjà pris par d'autres demandes : le blocage est posé (ou va l'être par la 5e).
      const fresh = await this.prisma.seller.findUnique({ where: { id: seller.id }, select: { pinLockedUntil: true } });
      const until = fresh?.pinLockedUntil ?? new Date(Date.now() + PIN_LOCK_MINUTES * 60 * 1000);
      throw new ForbiddenException({ message: lockedMessage(until), code: 'PIN_LOCKED' });
    }

    if (await bcrypt.compare(this.digest(pin), seller.pinHash)) {
      await this.prisma.seller.update({ where: { id: seller.id }, data: { pinFailedAttempts: 0 } });
      return;
    }

    if (attempt >= PIN_MAX_ATTEMPTS) {
      const until = new Date(Date.now() + PIN_LOCK_MINUTES * 60 * 1000);
      await this.prisma.seller.update({ where: { id: seller.id }, data: { pinLockedUntil: until } });
      this.logger.warn(`Code PIN bloqué après ${PIN_MAX_ATTEMPTS} erreurs : ${seller.email}`);
      void this.emailService.sendSellerPinLocked(seller.email, seller.firstName, until, PIN_MAX_ATTEMPTS).catch(() => undefined);
      throw new ForbiddenException({ message: lockedMessage(until), code: 'PIN_LOCKED' });
    }
    const left = PIN_MAX_ATTEMPTS - attempt;
    throw new BadRequestException({
      message: `Code PIN incorrect. ${left === 1 ? 'Dernier essai' : `Encore ${left} essais`} avant le blocage pendant ${PIN_LOCK_MINUTES} minutes.`,
      code: 'PIN_INCORRECT',
    });
  }
}
