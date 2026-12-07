import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { BUTTON_MAX, MAX_POPUP_DELAY_SECONDS, MESSAGE_MAX, PROMOTION_COLORS, PromotionColor, TITLE_MAX } from '../promotion-rules';

// Seul un vrai booléen compte (la conversion automatique ferait de « false » un vrai).
const strictBoolean = (key: string) => ({ obj }: { obj: Record<string, unknown> }) =>
  obj[key] === true ? true : obj[key] === false ? false : obj[key] === undefined ? undefined : 'invalide';
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
// Champ facultatif : une chaîne vide vaut « rien ».
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : trimmed({ value }));

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Champs modifiables d'une bannière ou d'une popup (null efface un champ facultatif). */
export class UpdatePromotionDto {
  @ApiPropertyOptional({ description: 'Titre (popup seulement)', maxLength: TITLE_MAX, nullable: true })
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((o) => o.title !== null)
  @IsString()
  @MaxLength(TITLE_MAX, { message: `Le titre compte ${TITLE_MAX} caractères au plus.` })
  title?: string | null;

  @ApiPropertyOptional({ description: 'Message affiché', maxLength: MESSAGE_MAX })
  @IsOptional()
  @Transform(trimmed)
  @IsString({ message: 'Écrivez le message à afficher.' })
  @MinLength(3, { message: 'Le message compte au moins 3 caractères.' })
  @MaxLength(MESSAGE_MAX, { message: `Le message compte ${MESSAGE_MAX} caractères au plus.` })
  message?: string;

  @ApiPropertyOptional({ description: 'Texte du bouton', maxLength: BUTTON_MAX, nullable: true })
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((o) => o.buttonLabel !== null)
  @IsString()
  @MaxLength(BUTTON_MAX, { message: `Le texte du bouton compte ${BUTTON_MAX} caractères au plus.` })
  buttonLabel?: string | null;

  @ApiPropertyOptional({ description: 'Produit mis en avant (lien du bouton)', nullable: true })
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((o) => o.productId !== null)
  @IsUUID('4', { message: 'Produit invalide.' })
  productId?: string | null;

  @ApiPropertyOptional({ description: 'Code promo à afficher', nullable: true })
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((o) => o.promoCodeId !== null)
  @IsUUID('4', { message: 'Code promo invalide.' })
  promoCodeId?: string | null;

  @ApiPropertyOptional({ enum: PROMOTION_COLORS })
  @IsOptional()
  @IsIn(PROMOTION_COLORS, { message: 'Couleur invalide.' })
  color?: PromotionColor;

  @ApiPropertyOptional({ description: 'Popup : secondes avant son ouverture (0 à 60)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Le délai doit être un nombre entier de secondes.' })
  @Min(0, { message: 'Le délai ne peut pas être négatif.' })
  @Max(MAX_POPUP_DELAY_SECONDS, { message: `Le délai est de ${MAX_POPUP_DELAY_SECONDS} secondes au plus.` })
  delaySeconds?: number;

  @ApiPropertyOptional({ description: 'Début de l’affichage (date et heure ISO)', nullable: true })
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((o) => o.startsAt !== null)
  @IsDateString({}, { message: 'Date de début invalide.' })
  startsAt?: string | null;

  @ApiPropertyOptional({ description: 'Fin de l’affichage (date et heure ISO)', nullable: true })
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((o) => o.endsAt !== null)
  @IsDateString({}, { message: 'Date de fin invalide.' })
  endsAt?: string | null;

  @ApiPropertyOptional({ description: 'Afficher (true) ou mettre en pause (false)' })
  @IsOptional()
  @Transform(strictBoolean('isActive'))
  @IsBoolean({ message: 'État invalide.' })
  isActive?: boolean;
}

/** Nouvelle bannière ou popup : le message est obligatoire (vérifié par le service). */
export class CreatePromotionDto extends UpdatePromotionDto {
  @ApiProperty({ enum: ['banner', 'popup'] })
  @IsIn(['banner', 'popup'], { message: 'Choisissez une bannière ou une popup.' })
  kind!: 'banner' | 'popup';
}

/** Page affichée : une fiche produit, une boutique, ou l'accueil (aucun des deux). */
export class PromotionQueryDto {
  @ApiPropertyOptional({ example: 'awa-digital', description: 'Adresse de la boutique affichée' })
  @IsOptional()
  @MaxLength(60)
  @Matches(SLUG, { message: 'Boutique invalide' })
  store?: string;

  @ApiPropertyOptional({ example: 'guide-whatsapp-business', description: 'Adresse du produit affiché' })
  @IsOptional()
  @MaxLength(255)
  @Matches(SLUG, { message: 'Produit invalide' })
  product?: string;
}

/** Ouverture d'une popup ou clic sur le bouton, signalé par la boutique. */
export class PromotionEventDto {
  @ApiProperty({ enum: ['affichage', 'clic'] })
  @IsIn(['affichage', 'clic'], { message: 'Événement invalide.' })
  type!: 'affichage' | 'clic';
}

/** Retrait (ou rétablissement) par l'admin d'une bannière ou d'une popup de vendeur. */
export class ModeratePromotionDto {
  @ApiProperty()
  @Transform(strictBoolean('disabledByAdmin'))
  @IsBoolean({ message: 'État invalide.' })
  disabledByAdmin!: boolean;
}
