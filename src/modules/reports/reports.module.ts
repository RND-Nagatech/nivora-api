import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AnalyticsRepository } from './analytics.repository.js';
import { AnalyticsService } from './analytics.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsRepository } from './reports.repository.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [SubscriptionsModule, AuthModule],
  controllers: [ReportsController],
  providers: [
    ReportsRepository,
    ReportsService,
    AnalyticsRepository,
    AnalyticsService,
  ],
})
export class ReportsModule {}
