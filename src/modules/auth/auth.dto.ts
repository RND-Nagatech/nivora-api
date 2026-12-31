import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LoginDto {
  @ApiProperty({ description: 'Email atau nomor HP Indonesia' })
  @IsString()
  @Length(1, 254)
  identifier!: string;

  @ApiProperty({ format: 'password', maxLength: 256 })
  @IsString()
  @Length(1, 256)
  password!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;

  @ApiPropertyOptional({
    description:
      'Identitas instalasi perangkat (UUID) untuk batas sesi per perangkat',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9-]{8,64}$/)
  installationId?: string;
}

export class RegisterDto {
  @ApiProperty({ description: 'Versi dokumen legal yang disetujui' })
  @IsString()
  @Length(1, 32)
  termsVersion!: string;

  @ApiProperty({
    description: 'Persetujuan Syarat & Ketentuan dan Kebijakan Privasi',
  })
  @IsBoolean()
  @Equals(true)
  acceptedTerms!: boolean;

  @ApiProperty()
  @IsString()
  @Length(1, 100)
  name!: string;

  @ApiProperty({ format: 'email' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(8, 32)
  phone?: string;

  @ApiProperty({ format: 'password', minLength: 12, maxLength: 128 })
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password!: string;

  @ApiProperty({ format: 'password' })
  @IsString()
  @Length(12, 128)
  passwordConfirmation!: string;
}

export class RefreshDto {
  @ApiProperty()
  @IsString()
  @Length(43, 43)
  refreshToken!: string;
}

export class DeleteAccountDto {
  @ApiProperty({ format: 'password' })
  @IsString()
  @Length(1, 256)
  password!: string;

  @ApiProperty({ description: 'Ketik HAPUS AKUN untuk mengonfirmasi' })
  @IsString()
  @Equals('HAPUS AKUN')
  confirmation!: string;
}

export class ChangePasswordDto {
  @ApiProperty({ format: 'password' })
  @IsString()
  @Length(1, 256)
  currentPassword!: string;

  @ApiProperty({ format: 'password', minLength: 12, maxLength: 128 })
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  newPassword!: string;

  @ApiProperty({ format: 'password' })
  @IsString()
  @Length(12, 128)
  newPasswordConfirmation!: string;
}
