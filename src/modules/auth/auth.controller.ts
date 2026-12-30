import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  DeleteAccountDto,
  ChangePasswordDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
} from './auth.dto.js';
import { AuthGuard, type AuthRequest } from './auth.guard.js';
import { ResetService } from './reset.service.js';
import {
  ForgotPasswordDto,
  VerifyResetOtpDto,
  ResetPasswordDto,
} from './reset.dto.js';
import { AuthService } from './auth.service.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly resetService: ResetService,
  ) {}
  @Post('register')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  register(@Body() body: RegisterDto) {
    return this.auth.register(body);
  }

  @Post('forgot-password')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  forgotPassword(@Body() body: ForgotPasswordDto) {
    return this.resetService.forgot(body);
  }

  @Post('verify-reset-otp')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  verifyResetOtp(@Body() body: VerifyResetOtpDto) {
    return this.resetService.verify(body);
  }

  @Post('reset-password')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  resetPassword(@Body() body: ResetPasswordDto) {
    return this.resetService.reset(body);
  }

  @Post('login')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  login(@Body() body: LoginDto) {
    return this.auth.login(body);
  }

  @Post('refresh')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  refresh(@Body() body: RefreshDto) {
    return this.auth.refresh(body.refreshToken);
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  me(@Req() request: AuthRequest) {
    return { user: request.principal.user };
  }

  @Post('logout')
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  logout(@Body() body: RefreshDto) {
    return this.auth.logout(body.refreshToken);
  }

  @Post('delete-account')
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  deleteAccount(@Req() request: AuthRequest, @Body() body: DeleteAccountDto) {
    return this.auth.deleteAccount(request.principal.user._id, body);
  }

  @Post('change-password')
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  changePassword(@Req() request: AuthRequest, @Body() body: ChangePasswordDto) {
    return this.auth.changePassword(request.principal.user._id, body);
  }
}
