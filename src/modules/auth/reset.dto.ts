import { IsEmail, IsString, Length, Matches } from 'class-validator';
export class ForgotPasswordDto {
  @IsEmail() @Length(1, 254) email!: string;
}
export class VerifyResetOtpDto {
  @IsEmail() @Length(1, 254) email!: string;
  @Matches(/^\d{6}$/) otp!: string;
}
export class ResetPasswordDto {
  @IsString() @Length(43, 43) resetToken!: string;
  @IsString() @Length(12, 128) newPassword!: string;
  @IsString() @Length(12, 128) passwordConfirmation!: string;
}
