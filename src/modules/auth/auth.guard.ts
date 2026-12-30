import {
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service.js';
import type { AuthPrincipal } from './auth.rules.js';

export interface AuthRequest extends Request {
  principal: AuthPrincipal;
}
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    request.principal = await this.auth.authenticate(
      request.headers.authorization,
    );
    return true;
  }
}
