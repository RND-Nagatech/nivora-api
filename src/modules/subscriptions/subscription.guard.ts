import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { AuthRequest } from '../auth/auth.guard.js';
import { SubscriptionsService } from './subscriptions.service.js';

@Injectable()
export class SubscriptionGuard implements CanActivate {
  constructor(private readonly subscriptions: SubscriptionsService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    await this.subscriptions.assertAccess(request.principal.user._id);
    if (request.path.includes('/reports/analytics/')) {
      const kind = request.params.kind;
      if (
        [
          'sales-stores',
          'sales-products',
          'destroyed',
          'undelivered',
          'low-stores',
          'top-stores',
        ].includes(String(kind))
      )
        await this.subscriptions.assertFeature(
          request.principal.user._id,
          'analytics',
        );
      if (request.query.storeId || request.query.productId)
        await this.subscriptions.assertFeature(
          request.principal.user._id,
          'advancedFilters',
        );
    }
    return true;
  }
}
