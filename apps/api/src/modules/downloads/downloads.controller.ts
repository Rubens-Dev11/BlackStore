import { Controller, Get, Header, HttpException, Param, Res, Req } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Response, Request } from 'express';
import { DownloadsService } from './downloads.service';

@ApiTags('Downloads')
@Controller('downloads')
export class DownloadsController {
  constructor(private readonly downloadsService: DownloadsService) {}

  @Get(':token/etat')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "État d'un lien (page explicative de la boutique), sans compter de téléchargement" })
  status(@Param('token') token: string) {
    return this.downloadsService.status(token);
  }

  @Get(':token')
  @ApiOperation({ summary: 'Streaming sécurisé du fichier' })
  async downloadFile(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    try {
      const delivery = await this.downloadsService.streamFile(token, req);
      if (delivery.kind === 'redirect') {
        return res.redirect(delivery.url);
      }
      // Copie personnalisée (PDF protégé) : propre à l'acheteur, elle ne doit être gardée par aucun cache.
      const asciiName = delivery.fileName.replace(/[^\x20-\x7E]|["\\]/g, '_');
      res.setHeader('Content-Type', delivery.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(delivery.fileName)}`);
      res.setHeader('Content-Length', String(delivery.body.length));
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.end(delivery.body);
    } catch (error) {
      // Lien ouvert depuis un e-mail : le client voit une page qui explique quoi faire,
      // pas une réponse technique. Les autres appels gardent l'erreur JSON.
      if (error instanceof HttpException && req.accepts(['json', 'html']) === 'html') {
        res.setHeader('Cache-Control', 'no-store');
        return res.redirect(303, this.downloadsService.errorPageUrl(token));
      }
      throw error;
    }
  }
}
