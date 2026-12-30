import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AUTH_SESSION,
  AUTH_USER,
  userSchema,
  sessionSchema,
} from './auth.schemas.js';
import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { ResetRepository } from './reset.repository.js';
import { ResetService } from './reset.service.js';
import { ResendMailService } from './resend-mail.service.js';
import { RESET_CHALLENGE, resetSchema } from './reset.schemas.js';
import { PasswordService } from './password.service.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AUTH_USER, schema: userSchema },
      { name: AUTH_SESSION, schema: sessionSchema },
      { name: RESET_CHALLENGE, schema: resetSchema },
    ]),
  ],
  controllers: [AuthController],
  providers: [
    AuthRepository,
    AuthService,
    PasswordService,
    AuthGuard,
    ResetRepository,
    ResetService,
    ResendMailService,
  ],
  exports: [AuthService, AuthGuard],
})
export class AuthModule {}
