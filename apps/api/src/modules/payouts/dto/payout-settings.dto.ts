import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsInt, Max, Min } from 'class-validator';

export class UpdatePayoutSettingsDto {
  @ApiProperty({ description: 'Envoi automatique des retraits par SasPay' })
  @IsBoolean({ message: 'Choix invalide pour l’envoi automatique' })
  autoPayouts!: boolean;

  @ApiProperty({ example: 250000, description: 'Plafond d’envois automatiques par vendeur sur 24 heures (FCFA)' })
  @IsInt({ message: 'Le plafond par vendeur doit être un nombre entier de FCFA' })
  @Min(5000, { message: 'Le plafond par vendeur doit faire au moins 5 000 FCFA' })
  @Max(10_000_000, { message: 'Le plafond par vendeur doit faire au plus 10 000 000 FCFA' })
  autoPayoutSellerDaily!: number;

  @ApiProperty({ example: 1000000, description: 'Plafond d’envois automatiques de toute la marketplace sur 24 heures (FCFA)' })
  @IsInt({ message: 'Le plafond total doit être un nombre entier de FCFA' })
  @Min(5000, { message: 'Le plafond total doit faire au moins 5 000 FCFA' })
  @Max(100_000_000, { message: 'Le plafond total doit faire au plus 100 000 000 FCFA' })
  autoPayoutDailyTotal!: number;
}
