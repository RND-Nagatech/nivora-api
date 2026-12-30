import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationsController } from './notifications.controller.js';
import { PushDevicesRepository } from './push-devices.repository.js';
import { PushNotificationService } from './push-notification.service.js';

@Module({
  imports: [AuthModule],
  controllers: [NotificationsController],
  providers: [PushDevicesRepository, PushNotificationService],
  exports: [PushNotificationService],
})
export class NotificationsModule {}
