import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AutomationTrigger } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { BUTTON_MAX, DELAY_LIMITS, MESSAGE_MAX, SUBJECT_MAX } from '../automation-rules';

// Seul un vrai booléen compte (la conversion automatique ferait de « false » un vrai).
const strictBoolean = (key: string) => ({ obj }: { obj: Record<string, unknown> }) =>
  obj[key] === true ? true : obj[key] === false ? false : obj[key] === undefined ? undefined : 'invalide';
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
// Champ facultatif : une chaîne vide vaut « rien ».
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : trimmed({ value }));

const MAX_DELAY = Math.max(DELAY_LIMITS.purchase.max, DELAY_LIMITS.abandoned.max);

/** Champs modifiables d'une automatisation (le déclencheur ne change pas : en créer une autre). */
export class UpdateAutomationDto {
  @ApiPropertyOptional({ description: 'Produit concerné (vide : tous les produits)', nullable: true })
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((o) => o.productId !== null)
  @IsUUID('4', { message: 'Produit invalide.' })
  productId?: string | null;

  @ApiPropertyOptional({ description: 'Heures entre l’achat (ou la commande non payée) et l’e-mail' })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Le délai doit être un nombre entier d’heures.' })
  @Min(0, { message: 'Le délai ne peut pas être négatif.' })
  @Max(MAX_DELAY, { message: 'Le délai est de 30 jours au plus.' })
  delayHours?: number;

  @ApiPropertyOptional({ description: 'Objet de l’e-mail ({client}, {produit} et {boutique} sont remplacés)', maxLength: SUBJECT_MAX })
  @IsOptional()
  @Transform(trimmed)
  @IsString({ message: 'Écrivez l’objet de l’e-mail.' })
  @MinLength(3, { message: 'L’objet compte au moins 3 caractères.' })
  @MaxLength(SUBJECT_MAX, { message: `L’objet compte ${SUBJECT_MAX} caractères au plus.` })
  subject?: string;

  @ApiPropertyOptional({ description: 'Message, en texte simple', maxLength: MESSAGE_MAX })
  @IsOptional()
  @Transform(trimmed)
  @IsString({ message: 'Écrivez le message de l’e-mail.' })
  @MinLength(10, { message: 'Le message compte au moins 10 caractères.' })
  @MaxLength(MESSAGE_MAX, { message: `Le message compte ${MESSAGE_MAX} caractères au plus.` })
  message?: string;

  @ApiPropertyOptional({ description: 'Texte du bouton (vide : texte proposé par BlackStore)', maxLength: BUTTON_MAX, nullable: true })
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((o) => o.buttonLabel !== null)
  @IsString()
  @MaxLength(BUTTON_MAX, { message: `Le texte du bouton compte ${BUTTON_MAX} caractères au plus.` })
  buttonLabel?: string | null;

  @ApiPropertyOptional({ description: 'Active (true) ou en pause (false)' })
  @IsOptional()
  @Transform(strictBoolean('isActive'))
  @IsBoolean({ message: 'Valeur invalide pour l’activation.' })
  isActive?: boolean;
}

export class CreateAutomationDto extends UpdateAutomationDto {
  @ApiProperty({ enum: AutomationTrigger, description: 'purchase : après un achat ; abandoned : commande non finalisée' })
  @IsIn(Object.values(AutomationTrigger), { message: 'Choisissez quand envoyer l’e-mail.' })
  trigger!: AutomationTrigger;
}

export class ModerateAutomationDto {
  @ApiProperty({ description: 'true : retirée par BlackStore ; false : rétablie' })
  @Transform(strictBoolean('disabledByAdmin'))
  @IsBoolean({ message: 'Valeur invalide.' })
  disabledByAdmin!: boolean;
}
