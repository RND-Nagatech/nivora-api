import { InspectionsModule } from './modules/inspections/inspections.module.js';
import { Module } from '@nestjs/common';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { FirebaseInfrastructureModule } from './integrations/firebase/firebase-infrastructure.module.js';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { validateEnvironment } from './config/environment.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { ProductsModule } from './modules/products/products.module.js';
import { ConsignmentsModule } from './modules/consignments/consignments.module.js';
import { StoresModule } from './modules/stores/stores.module.js';
import { RemindersModule } from './modules/reminders/reminders.module.js';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module.js';
import { SetupGuideModule } from './modules/setup-guide/setup-guide.module.js';
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnvironment,
    }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }]),
    FirebaseInfrastructureModule,
    NotificationsModule,
    DatabaseModule,
    HealthModule,
    AuthModule,
    ReportsModule,
    ProductsModule,
    ConsignmentsModule,
    InspectionsModule,
    StoresModule,
    RemindersModule,
    SubscriptionsModule,
    SetupGuideModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
