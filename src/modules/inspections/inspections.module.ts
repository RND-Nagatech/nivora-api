import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { InspectionsController } from './inspections.controller.js';
import { InspectionsRepository } from './inspections.repository.js';
import { InspectionsService } from './inspections.service.js';
@Module({
  imports: [SubscriptionsModule, AuthModule],
  controllers: [InspectionsController],
  providers: [InspectionsRepository, InspectionsService],
})
export class InspectionsModule {}
