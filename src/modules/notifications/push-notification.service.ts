import { Injectable } from '@nestjs/common';
import { FirebaseAdminService } from '../../integrations/firebase/firebase-admin.service.js';
import { PushDevicesRepository } from './push-devices.repository.js';

// Internal transport for a committed outbox job. No public broadcast endpoint.
@Injectable()
export class PushNotificationService {
  constructor(
    private readonly firebase: FirebaseAdminService,
    private readonly devices: PushDevicesRepository,
  ) {}

  async sendToUser(
    userId: string,
    message: { title: string; body: string; eventId: string },
  ) {
    const devices = await this.devices.activeForUser(userId);
    if (!devices.length) return { sent: 0, failed: 0 };
    const response = await this.firebase.messaging().sendEachForMulticast({
      tokens: devices.map((device) => device.token),
      notification: {
        title: message.title.slice(0, 120),
        body: message.body.slice(0, 500),
      },
      data: { eventId: message.eventId },
    });
    const invalid = response.responses.flatMap((result, index) =>
      [
        'messaging/invalid-registration-token',
        'messaging/registration-token-not-registered',
      ].includes(result.error?.code ?? '')
        ? [devices[index]!.id]
        : [],
    );
    await this.devices.removeInvalid(invalid);
    return { sent: response.successCount, failed: response.failureCount };
  }
}
