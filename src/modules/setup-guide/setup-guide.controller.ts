import { Controller, Get, Header, Patch, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, type AuthRequest } from '../auth/auth.guard.js';
import { SetupGuideService } from './setup-guide.service.js';

@ApiTags('Setup guide')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('setup-guide')
export class SetupGuideController {
  constructor(private readonly guide: SetupGuideService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  current(@Req() request: AuthRequest) {
    return this.guide.current(request.principal.user._id);
  }

  @Patch('seen')
  @Header('Cache-Control', 'no-store')
  acknowledge(@Req() request: AuthRequest) {
    return this.guide.acknowledge(request.principal.user._id);
  }
}
