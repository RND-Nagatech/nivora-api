import { SubscriptionGuard } from '../subscriptions/subscription.guard.js';
import { Controller, Get, Header, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, type AuthRequest } from '../auth/auth.guard.js';
import { RemindersService } from './reminders.service.js';

@ApiTags('Reminders')
@ApiBearerAuth()
@UseGuards(AuthGuard, SubscriptionGuard)
@Controller('reminders')
export class RemindersController {
  constructor(private readonly service: RemindersService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() request: AuthRequest) {
    return this.service.list(request.principal.user._id);
  }
}
