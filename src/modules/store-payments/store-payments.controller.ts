import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, type AuthRequest } from '../auth/auth.guard.js';
import { SubscriptionGuard } from '../subscriptions/subscription.guard.js';
import {
  RecordStorePaymentDto,
  SettlementParam,
  StorePaymentListDto,
} from './store-payments.dto.js';
import { StorePaymentsService } from './store-payments.service.js';

@ApiTags('Store payments')
@ApiBearerAuth()
@UseGuards(AuthGuard, SubscriptionGuard)
@Controller('store-payments')
export class StorePaymentsController {
  constructor(private readonly service: StorePaymentsService) {}
  @Get('settlements')
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthRequest, @Query() query: StorePaymentListDto) {
    return this.service.list(req.principal.user._id, query);
  }
  @Get('settlements/:id')
  @Header('Cache-Control', 'no-store')
  detail(@Req() req: AuthRequest, @Param() param: SettlementParam) {
    return this.service.detail(req.principal.user._id, param.id);
  }
  @Post()
  @Header('Cache-Control', 'no-store')
  record(
    @Req() req: AuthRequest,
    @Body() body: RecordStorePaymentDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.record(req.principal.user._id, body, key);
  }
}
