import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { API_KEY_SCOPES, ApiKeyScope, WEBHOOK_EVENTS } from '../integration-rules';

// Seul un vrai booléen compte (la conversion automatique ferait de « false » un vrai).
const strictBoolean = (key: string) => ({ obj }: { obj: Record<string, unknown> }) =>
  obj[key] === true ? true : obj[key] === false ? false : obj[key] === undefined ? undefined : 'invalide';
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

const KINDS = ['webhook', 'brevo', 'mailchimp'] as const;

/** Champs communs à la création et à la modification. */
export class UpdateIntegrationDto {
  @ApiPropertyOptional({ description: 'Nom affiché (ex. « Zapier — Google Sheets »)' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60, { message: 'Le nom fait 60 caractères au plus.' })
  name?: string;

  @ApiPropertyOptional({ description: 'Webhook : adresse https donnée par Zapier, Make ou n8n' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(500, { message: 'L’adresse fait 500 caractères au plus.' })
  url?: string;

  @ApiPropertyOptional({ description: 'Webhook : événements envoyés', enum: WEBHOOK_EVENTS, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(WEBHOOK_EVENTS.length)
  @IsIn(WEBHOOK_EVENTS, { each: true, message: 'Événement inconnu.' })
  events?: string[];

  @ApiPropertyOptional({ description: 'Brevo ou Mailchimp : clé d’API (gardée chiffrée, jamais réaffichée)' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(200, { message: 'Clé d’API trop longue.' })
  apiKey?: string;

  @ApiPropertyOptional({ description: 'Brevo : numéro de liste ; Mailchimp : identifiant d’audience' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  listId?: string;

  @ApiPropertyOptional({ description: 'Mettre en pause (false) ou réactiver (true)' })
  @IsOptional()
  @Transform(strictBoolean('isActive'))
  @IsBoolean({ message: 'isActive doit valoir true ou false.' })
  isActive?: boolean;
}

export class CreateIntegrationDto extends UpdateIntegrationDto {
  @ApiProperty({ enum: KINDS, description: 'webhook (Zapier, Make, n8n…), brevo ou mailchimp' })
  @IsIn(KINDS, { message: 'Type d’intégration inconnu.' })
  kind!: (typeof KINDS)[number];
}

export class ModerateIntegrationDto {
  @ApiProperty({ description: 'true : retirer l’intégration du vendeur ; false : la rétablir (le vendeur la réactive)' })
  @Transform(strictBoolean('disabledByAdmin'))
  @IsBoolean({ message: 'disabledByAdmin doit valoir true ou false.' })
  disabledByAdmin!: boolean;
}

export class CreateApiKeyDto {
  @ApiProperty({ description: 'Nom pour la reconnaître (ex. « Make », « Mon site »)' })
  @Transform(trimmed)
  @IsString()
  @MinLength(2, { message: 'Donnez un nom à la clé (2 caractères au moins).' })
  @MaxLength(60, { message: 'Le nom fait 60 caractères au plus.' })
  name!: string;

  @ApiPropertyOptional({ description: 'Code PIN du vendeur (espace vendeur seulement)' })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  pin?: string;
}

/** Clé créée par l'administrateur : pour les ventes de Kit Studio, ou pour ses agents. */
export class CreateAdminApiKeyDto extends CreateApiKeyDto {
  @ApiPropertyOptional({ enum: API_KEY_SCOPES, description: 'store : ventes et produits de Kit Studio ; agents : agents de Kit Studio' })
  @IsOptional()
  @IsIn(API_KEY_SCOPES, { message: 'Type de clé inconnu.' })
  scope?: ApiKeyScope;
}

/** API publique : abonnement d'un webhook par un outil (Make, n8n, Zapier…). */
export class PublicWebhookDto {
  @ApiProperty({ description: 'Adresse https appelée à chaque événement' })
  @Transform(trimmed)
  @IsString()
  @MaxLength(500)
  url!: string;

  @ApiPropertyOptional({ enum: WEBHOOK_EVENTS, isArray: true, description: 'Par défaut : tous les événements' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(WEBHOOK_EVENTS.length)
  @IsIn(WEBHOOK_EVENTS, { each: true, message: 'Événement inconnu.' })
  events?: string[];

  @ApiPropertyOptional({ description: 'Nom affiché dans Kit Studio' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  name?: string;
}

export class SalesQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @ApiPropertyOptional({ default: 50, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'Ventes payées depuis cette date (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  since?: string;
}
