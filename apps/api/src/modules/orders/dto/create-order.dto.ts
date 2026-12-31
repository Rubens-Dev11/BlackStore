import { IsString, IsEmail, IsArray, ValidateNested, IsOptional, IsNumber, Min, Max, MinLength, MaxLength, Equals, IsBoolean, isURL } from 'class-validator';
import { Transform, Type } from 'class-transformer';

/** Étiquette de provenance : texte d'au plus 100 caractères (taille de la colonne), sinon rien. */
const provenance = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 100) || undefined : undefined);

class OrderItemDto {
  @IsString()
  productId!: string;

  // Chaque unité devient un article de commande : une limite évite les commandes démesurées.
  @IsNumber()
  @Min(1)
  @Max(20, { message: 'Pas plus de 20 exemplaires d’un même produit par commande' })
  quantity!: number;
}

export class CreateOrderDto {
  @IsEmail()
  customerEmail!: string;

  @IsString()
  @MinLength(2)
  customerName!: string;

  @IsString()
  @IsOptional()
  customerPhone?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items!: OrderItemDto[];

  // Provenance de la visite : une simple statistique, qui ne doit jamais empêcher un achat (valeur coupée ou ignorée).
  // Valeur d'origine lue dans « obj » : la conversion automatique ferait d'un objet le texte « [object Object] ».
  @Transform(({ obj }) => provenance(obj.utm_source)?.toLowerCase())
  @IsOptional()
  utm_source?: string;

  @Transform(({ obj }) => provenance(obj.utm_medium)?.toLowerCase())
  @IsOptional()
  utm_medium?: string;

  @Transform(({ obj }) => provenance(obj.utm_campaign))
  @IsOptional()
  utm_campaign?: string;

  @Transform(({ obj }) => provenance(obj.utm_content))
  @IsOptional()
  utm_content?: string;

  @Transform(({ value }) => (typeof value === 'string' && value.length <= 500 && isURL(value, { protocols: ['http', 'https'], require_protocol: true }) ? value : undefined))
  @IsOptional()
  referrer_url?: string;

  /** Code promo (un seul par commande) ; vérifié et compté dans la transaction de création. */
  @IsString()
  @IsOptional()
  @MaxLength(40)
  promoCode?: string;

  /** Conditions générales de vente et politique de remboursement acceptées (case à cocher). */
  // Seul un vrai booléen « true » vaut acceptation (la conversion automatique ferait de « false » un vrai).
  @Transform(({ obj }) => obj.acceptTerms === true)
  @Equals(true, { message: "Acceptez les conditions générales de vente pour passer commande" })
  acceptTerms!: boolean;

  /** Case facultative (décochée par défaut) : nom et e-mail transmis aux boutiques de la commande et à leurs outils. */
  @IsOptional()
  @Transform(({ obj }) => obj.shareContact === true)
  @IsBoolean()
  shareContact?: boolean;
}