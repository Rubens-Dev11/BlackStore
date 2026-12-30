import { IsBoolean, IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LoginDto {
  @ApiProperty({ example: 'admin@blackstore.cm' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsEmail({}, { message: 'L\'email doit être valide' })
  email!: string;

  @ApiProperty({ example: 'votre-mot-de-passe' })
  @IsString()
  @MinLength(6, { message: 'Le mot de passe doit faire au moins 6 caractères' })
  password!: string;

  @ApiPropertyOptional({ description: 'Rester connecté 30 jours (sinon, jusqu’à la fermeture du navigateur)' })
  @IsOptional()
  @Transform(({ obj }) => obj.remember)
  @IsBoolean({ message: 'Valeur invalide pour « Rester connecté ».' })
  remember?: boolean;
}
