import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { StoresController } from './stores.controller.js';
import { StoresRepository } from './stores.repository.js';
import { StoresService } from './stores.service.js';
@Module({
  imports: [SubscriptionsModule, AuthModule],
  controllers: [StoresController],
  providers: [StoresRepository, StoresService],
})
export class StoresModule {}
