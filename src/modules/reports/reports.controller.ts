import { SubscriptionGuard } from '../subscriptions/subscription.guard.js';
import {
  Controller,
  Get,
  Header,
  Param,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, type AuthRequest } from '../auth/auth.guard.js';
import { AnalyticsService } from './analytics.service.js';
import { ReportsService } from './reports.service.js';

@ApiTags('Reports')
@ApiBearerAuth()
@UseGuards(AuthGuard, SubscriptionGuard)
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly analytics: AnalyticsService,
  ) {}

  @Get('analytics/:kind')
  @Header('Cache-Control', 'no-store')
  report(
    @Req() request: AuthRequest,
    @Param('kind') kind: string,
    @Query('month') month?: string,
    @Query('storeId') storeId?: string,
    @Query('productId') productId?: string,
  ) {
    return this.analytics.report(
      request.principal.user._id,
      kind,
      month,
      storeId,
      productId,
    );
  }

  @Get('dashboard')
  @Header('Cache-Control', 'no-store')
  dashboard(@Req() request: AuthRequest, @Query('month') month?: string) {
    return this.reports.dashboard(request.principal.user._id, month);
  }
}
