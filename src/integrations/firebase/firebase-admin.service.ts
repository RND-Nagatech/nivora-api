import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  applicationDefault,
  getApps,
  initializeApp,
  type App,
} from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';

@Injectable()
export class FirebaseAdminService {
  private app?: App;

  get pushEnabled(): boolean {
    return process.env.FCM_ENABLED === 'true';
  }

  get storageEnabled(): boolean {
    return process.env.MEDIA_STORAGE_DRIVER === 'firebase';
  }

  private getApp(): App {
    if (this.app) return this.app;
    const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
    if (!projectId)
      throw new ServiceUnavailableException('Firebase belum dikonfigurasi.');
    this.app =
      getApps().find((app) => app.name === 'nivora') ??
      initializeApp({ credential: applicationDefault(), projectId }, 'nivora');
    return this.app;
  }

  bucket() {
    const name = process.env.FIREBASE_STORAGE_BUCKET?.trim();
    if (!this.storageEnabled || !name)
      throw new ServiceUnavailableException(
        'Penyimpanan Firebase belum dikonfigurasi.',
      );
    return getStorage(this.getApp()).bucket(name);
  }

  messaging() {
    if (!this.pushEnabled)
      throw new ServiceUnavailableException(
        'Push notification belum diaktifkan.',
      );
    return getMessaging(this.getApp());
  }
}
