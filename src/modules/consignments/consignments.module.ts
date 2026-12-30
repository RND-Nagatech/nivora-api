import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ConsignmentsController } from './consignments.controller.js';
import { ConsignmentsRepository } from './consignments.repository.js';
import { ConsignmentsService } from './consignments.service.js';

@Module({
  imports: [SubscriptionsModule, AuthModule],
  controllers: [ConsignmentsController],
  providers: [ConsignmentsRepository, ConsignmentsService],
})
export class ConsignmentsModule {}
