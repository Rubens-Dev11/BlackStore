import { IsEmail } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

/** Mot de passe oublié : adresse de connexion de l'admin. */
export class ForgotPasswordDto {
  @ApiProperty({ example: 'vous@exemple.com' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsEmail({}, { message: 'Indiquez votre adresse e-mail de connexion' })
  email!: string;
}
