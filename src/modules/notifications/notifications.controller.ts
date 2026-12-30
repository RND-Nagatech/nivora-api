import {
  Body,
  Controller,
  Delete,
  Header,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, type AuthRequest } from '../auth/auth.guard.js';
import { RegisterPushDeviceDto } from './push-devices.dto.js';
import { PushDevicesRepository } from './push-devices.repository.js';
import { FirebaseAdminService } from '../../integrations/firebase/firebase-admin.service.js';
import { ServiceUnavailableException } from '@nestjs/common';

@ApiTags('Notifications')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('notifications/devices')
export class NotificationsController {
  constructor(
    private readonly devices: PushDevicesRepository,
    private readonly firebase: FirebaseAdminService,
  ) {}
  @Post()
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async register(
    @Req() request: AuthRequest,
    @Body() dto: RegisterPushDeviceDto,
  ) {
    if (!this.firebase.pushEnabled)
      throw new ServiceUnavailableException(
        'Push notification belum diaktifkan.',
      );
    await this.devices.register(
      request.principal.user._id,
      request.principal.sessionId,
      dto.token,
      dto.platform,
    );
  }
  @Delete()
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async unregister(@Req() request: AuthRequest) {
    await this.devices.unregister(
      request.principal.user._id,
      request.principal.sessionId,
    );
  }
}
