import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import type { Environment } from '../config/environment.js';
@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environment, true>) => ({
        uri: config.get('MONGODB_URI', { infer: true }),
        autoIndex: false,
        autoCreate: false,
        maxPoolSize: 10,
        minPoolSize: 0,
        serverSelectionTimeoutMS: config.get(
          'MONGODB_SERVER_SELECTION_TIMEOUT_MS',
          { infer: true },
        ),
        socketTimeoutMS: 10000,
        connectTimeoutMS: 5000,
        retryAttempts: 0,
        bufferCommands: false,
        connectionErrorFactory: () =>
          new Error(
            'Koneksi MongoDB gagal. Periksa konfigurasi dan kesiapan database.',
          ),
      }),
    }),
  ],
  exports: [MongooseModule],
})
export class DatabaseModule {}
