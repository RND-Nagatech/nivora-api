import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { SetupGuideController } from './setup-guide.controller.js';
import { SetupGuideService } from './setup-guide.service.js';

@Module({
  imports: [AuthModule],
  controllers: [SetupGuideController],
  providers: [SetupGuideService],
})
export class SetupGuideModule {}
