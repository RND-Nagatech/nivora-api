import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module.js';
import {
  ProductsController,
  WorkspacesController,
} from './products.controller.js';
import { ProductsRepository } from './products.repository.js';
import { ProductsService } from './products.service.js';
import {
  PRODUCT,
  productSchema,
  STOCK_MOVEMENT,
  stockMovementSchema,
  WORKSPACE,
  workspaceSchema,
} from './products.schemas.js';

@Module({
  imports: [
    SubscriptionsModule,
    AuthModule,
    MongooseModule.forFeature([
      { name: WORKSPACE, schema: workspaceSchema },
      { name: PRODUCT, schema: productSchema },
      { name: STOCK_MOVEMENT, schema: stockMovementSchema },
    ]),
  ],
  controllers: [WorkspacesController, ProductsController],
  providers: [ProductsRepository, ProductsService],
})
export class ProductsModule {}
