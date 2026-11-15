import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { IpThrottlerGuard } from '../auth/guards/ip-throttler.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AnnouncementsService } from './announcements.service';

export class AnnounceDto {
  /** Nouveautés de la version (facultatif), affichées dans l'e-mail. */
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: 'Le message fait au plus 2 000 caractères.' })
  message?: string;
}

@ApiTags('Annonces — désinscription')
@Controller('announcements')
@UseGuards(IpThrottlerGuard)
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  /**
   * Lien « Ne plus recevoir ces annonces » (bouton de la page de désinscription) et désinscription en un
   * clic de Gmail (POST sur l'adresse List-Unsubscribe, jeton dans l'adresse). Jamais sur un simple GET :
   * les messageries qui ouvrent les liens pour les analyser ne désinscrivent personne.
   */
  @Post('unsubscribe')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @ApiOperation({ summary: 'Ne plus recevoir les annonces de mises à jour (jeton du lien de l’e-mail)' })
  @ApiResponse({ status: 400, description: 'Lien invalide' })
  unsubscribe(@Query('jeton') queryToken?: string, @Body() body?: { jeton?: unknown }) {
    const token = typeof body?.jeton === 'string' ? body.jeton : queryToken;
    return this.announcements.unsubscribe(token);
  }
}

@ApiTags('Annonces — administration')
@ApiBearerAuth()
@Controller('admin/announcements')
@UseGuards(JwtAuthGuard)
export class AdminAnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Get('products/:productId')
  @ApiOperation({ summary: 'Avant d’annoncer : nombre de destinataires, désinscrits, clients du produit, annonces passées' })
  overview(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.announcements.overview(productId);
  }

  @Post('products/:productId')
  @ApiOperation({ summary: 'Annoncer la mise à jour d’un produit à tous les clients (envoi en arrière-plan)' })
  @ApiResponse({ status: 409, description: 'Produit hors ligne, annonce en cours ou toute récente, aucun client' })
  announce(@Param('productId', ParseUUIDPipe) productId: string, @Body() dto: AnnounceDto) {
    return this.announcements.announce(productId, dto.message);
  }
}
