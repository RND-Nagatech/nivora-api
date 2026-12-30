import { IsIn, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RegisterPushDeviceDto {
  @IsString()
  @MinLength(20)
  @MaxLength(4096)
  @Matches(/^[A-Za-z0-9_:.-]+$/)
  token!: string;

  @IsIn(['android', 'ios'])
  platform!: 'android' | 'ios';
}
