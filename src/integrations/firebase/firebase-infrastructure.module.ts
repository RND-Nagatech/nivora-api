import { Global, Module } from '@nestjs/common';
import { FirebaseAdminService } from './firebase-admin.service.js';
import { ProductMediaService } from './product-media.service.js';

@Global()
@Module({
  providers: [FirebaseAdminService, ProductMediaService],
  exports: [FirebaseAdminService, ProductMediaService],
})
export class FirebaseInfrastructureModule {}
