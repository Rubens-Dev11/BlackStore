import {
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  Get,
  HttpCode,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'crypto';
import { Request } from 'express';
import { diskStorage } from 'multer';
import { tmpdir } from 'os';
import { IntegrationsService } from '../integrations/integrations.service';
import { SELLER_IMAGE_MAX_BYTES } from '../seller-products/seller-files';
import { AGENT_FILE_MAX_BYTES } from './agent-rules';
import { AgentsService } from './agents.service';
import { CreateAgentProductDto, SellerMessageDto } from './dto/agents.dto';
import 'multer';

/** Clé « agents » créée par l'administrateur ; une clé de boutique est refusée. */
@Injectable()
export class AgentKeyGuard implements CanActivate {
  constructor(private readonly integrations: IntegrationsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const header = context.switchToHttp().getRequest<Request>().headers.authorization;
    const key = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!key || !(await this.integrations.authenticate(key, 'agents'))) {
      throw new UnauthorizedException('Clé des agents manquante ou invalide.');
    }
    return true;
  }
}

const productFile = FileInterceptor('file', {
  storage: diskStorage({ destination: tmpdir(), filename: (_req, _file, done) => done(null, `blackstore-agent-${randomUUID()}`) }),
  limits: { fileSize: AGENT_FILE_MAX_BYTES, files: 1 },
});

@ApiTags('Agents de Kit Studio')
@ApiHeader({ name: 'Authorization', description: 'Bearer bs_… (clé « agents » créée par l’administrateur)' })
@Controller('agents/v1')
@UseGuards(AgentKeyGuard)
export class AgentsController {
  constructor(private readonly agents: AgentsService) {}

  @Get('etat')
  @ApiOperation({ summary: 'État de la place de marché pour les agents, sans donnée personnelle de contact' })
  state() {
    return this.agents.state();
  }

  @Post('vendeurs/:id/valider')
  @HttpCode(200)
  @ApiOperation({ summary: 'Valider un vendeur en attente (après l’accord de l’administrateur)' })
  approveSeller(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.approveSeller(id);
  }

  @Post('vendeurs/:id/message')
  @HttpCode(200)
  @ApiOperation({ summary: 'E-mail d’accompagnement à un vendeur, une seule fois par étape' })
  messageSeller(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SellerMessageDto) {
    return this.agents.messageSeller(id, dto.kind);
  }

  @Post('produits')
  @ApiOperation({ summary: 'Déposer un brouillon de produit Kit Studio, invisible sur le site' })
  createDraft(@Body() dto: CreateAgentProductDto) {
    return this.agents.createDraft(dto);
  }

  @Post('produits/:id/fichier')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(productFile)
  uploadFile(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    return this.agents.uploadFile(id, file);
  }

  @Post('produits/:id/couverture')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: SELLER_IMAGE_MAX_BYTES, files: 1 } }))
  uploadCover(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    return this.agents.uploadCover(id, file);
  }

  @Post('produits/:id/mettre-en-vente')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mettre un brouillon en vente (après l’accord de l’administrateur)' })
  publish(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.publishDraft(id);
  }

  @Delete('produits/:id')
  @ApiOperation({ summary: 'Supprimer un brouillon refusé, jamais mis en vente' })
  removeDraft(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.removeDraft(id);
  }

  @Post('produits-vendeurs/:id/valider')
  @HttpCode(200)
  @ApiOperation({ summary: 'Valider un produit de vendeur en attente (après l’accord de l’administrateur)' })
  approveProduct(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.approveProduct(id);
  }
}
