import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsUUID, Matches } from 'class-validator';
import { TrackingIdProperty } from '../tracking-ids';

/** Outils de mesure de BlackStore (admin) ; un champ vide retire l'outil, un champ absent le garde. */
export class UpdatePlatformTrackingDto {
  @TrackingIdProperty('metaPixelId')
  metaPixelId?: string | null;

  @TrackingIdProperty('tiktokPixelId')
  tiktokPixelId?: string | null;

  @TrackingIdProperty('googleAnalyticsId')
  googleAnalyticsId?: string | null;

  @TrackingIdProperty('googleTagManagerId')
  googleTagManagerId?: string | null;
}

/** Contexte de la page affichée : une boutique et/ou des produits (fiche, panier, commande). */
export class TrackingQueryDto {
  @ApiPropertyOptional({ example: 'awa-digital', description: 'Adresse de la boutique affichée' })
  @IsOptional()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: 'Boutique invalide' })
  store?: string;

  @ApiPropertyOptional({ description: 'Identifiants des produits affichés, séparés par des virgules (50 au plus)' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? [...new Set(value.split(',').map((id) => id.trim()).filter(Boolean))] : value,
  )
  @IsArray()
  @ArrayMaxSize(50, { message: '50 produits au plus' })
  @IsUUID('4', { each: true, message: 'Produit invalide' })
  products?: string[];
}
