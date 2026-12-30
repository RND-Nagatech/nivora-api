import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { StorePaymentsController } from './store-payments.controller.js';
import { StorePaymentsRepository } from './store-payments.repository.js';
import { StorePaymentsService } from './store-payments.service.js';
@Module({
  imports: [AuthModule, SubscriptionsModule],
  controllers: [StorePaymentsController],
  providers: [StorePaymentsRepository, StorePaymentsService],
})
export class StorePaymentsModule {}
