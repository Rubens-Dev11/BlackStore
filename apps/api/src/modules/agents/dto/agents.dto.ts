import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { SELLER_STEPS, SellerStep } from '../agent-rules';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Produit de BlackStore préparé par l'agent « Forge » : textes bruts (jamais de HTML). */
export class CreateAgentProductDto {
  @ApiProperty()
  @Transform(trimmed)
  @IsString()
  @MinLength(3, { message: 'Le nom fait 3 caractères au moins.' })
  @MaxLength(120, { message: 'Le nom fait 120 caractères au plus.' })
  name!: string;

  @ApiProperty({ description: 'Une phrase, affichée sous le nom' })
  @Transform(trimmed)
  @IsString()
  @MinLength(10, { message: 'Le résumé fait 10 caractères au moins.' })
  @MaxLength(300, { message: 'Le résumé fait 300 caractères au plus.' })
  shortDescription!: string;

  @ApiProperty({ description: 'Texte brut ; une ligne vide sépare deux paragraphes' })
  @Transform(trimmed)
  @IsString()
  @MinLength(80, { message: 'La description fait 80 caractères au moins.' })
  @MaxLength(8000, { message: 'La description fait 8 000 caractères au plus.' })
  description!: string;

  @ApiProperty({ description: 'FCFA : 0 (gratuit) ou 200 au moins' })
  @IsInt({ message: 'Le prix est un nombre entier de FCFA.' })
  @Min(0)
  @Max(500_000, { message: 'Le prix ne dépasse pas 500 000 FCFA.' })
  price!: number;

  @ApiProperty({ description: 'Adresse de la catégorie (voir GET agents/v1/etat, « categories »)' })
  @Transform(trimmed)
  @IsString()
  @Matches(/^[a-z0-9-]{1,100}$/, { message: 'Catégorie invalide.' })
  category!: string;

  @ApiPropertyOptional({ isArray: true, type: String })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10, { message: '10 mots-clés au plus.' })
  @IsString({ each: true })
  @MaxLength(30, { each: true, message: 'Un mot-clé fait 30 caractères au plus.' })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(70)
  seoTitle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(160)
  seoDescription?: string;
}

export class SellerMessageDto {
  @ApiProperty({ enum: SELLER_STEPS, description: 'Sujet de l’e-mail ; il doit correspondre à l’étape où se trouve le vendeur' })
  @IsIn(SELLER_STEPS, { message: 'Sujet inconnu.' })
  kind!: SellerStep;
}
