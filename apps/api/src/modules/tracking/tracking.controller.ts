import { Body, Controller, Get, Header, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { TrackingQueryDto, UpdatePlatformTrackingDto } from './dto/tracking.dto';
import { TrackingService } from './tracking.service';

@ApiTags('Suivi publicitaire')
@Controller('tracking')
export class TrackingController {
  constructor(private readonly trackingService: TrackingService) {}

  @Get()
  // Appelée à chaque page de la boutique : plus de marge que la limite générale, et gardée 1 min en cache.
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({ summary: 'Pixels (Meta, TikTok, Google) à charger sur la page affichée, après accord du visiteur' })
  publicConfig(@Query() query: TrackingQueryDto) {
    return this.trackingService.publicConfig(query);
  }
}

@ApiTags('Suivi publicitaire — administration')
@ApiBearerAuth()
@Controller('admin/tracking')
@UseGuards(JwtAuthGuard)
export class AdminTrackingController {
  constructor(private readonly trackingService: TrackingService) {}

  @Get()
  @ApiOperation({ summary: 'Pixels de BlackStore' })
  get() {
    return this.trackingService.adminConfig();
  }

  @Put()
  @ApiOperation({ summary: 'Modifier les pixels de BlackStore (identifiants seulement)' })
  update(@Body() dto: UpdatePlatformTrackingDto) {
    return this.trackingService.updatePlatform(dto);
  }
}
