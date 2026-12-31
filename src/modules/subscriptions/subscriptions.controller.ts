import {
  Body,
  Controller,
  Headers,
  Header,
  Post,
  Get,
  Req,
  UseGuards,
  BadRequestException,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import { IsIn, IsString } from 'class-validator';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthGuard, type AuthRequest } from '../auth/auth.guard.js';
import { SubscriptionsService } from './subscriptions.service.js';
import { paymentFacts, SingaPayService } from './singapay.service.js';
import { subscriptionFeatures } from './subscription-policy.js';

export class FeatureDto {
  @IsString() @IsIn(subscriptionFeatures) feature!: string;
}
class CheckoutDto {
  @IsString() @IsIn(['personal', 'pro']) plan!: string;
  @IsString() @IsIn(['monthly', 'annual']) cycle!: 'monthly' | 'annual';
}
@ApiTags('Subscriptions')
@Controller('subscriptions')
export class SubscriptionsController {
  constructor(
    private readonly service: SubscriptionsService,
    private readonly provider: SingaPayService,
  ) {}
  @Get('current')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @Header('Cache-Control', 'no-store')
  current(@Req() request: AuthRequest) {
    return this.service.current(request.principal.user._id);
  }
  @Post('sync')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  sync(@Req() request: AuthRequest) {
    return this.service.sync(request.principal.user._id);
  }
  @Post('authorize')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  authorize(@Req() request: AuthRequest, @Body() dto: FeatureDto) {
    return this.service.assertFeature(request.principal.user._id, dto.feature);
  }
  @Post('checkout')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  checkout(
    @Req() request: AuthRequest,
    @Body() dto: CheckoutDto,
    @Headers('idempotency-key') key?: string,
  ) {
    if (!key || !/^[a-zA-Z0-9_-]{16,80}$/.test(key))
      throw new BadRequestException('Kunci transaksi tidak valid.');
    return this.service.checkout(
      request.principal.user._id,
      dto.plan,
      dto.cycle,
      key,
    );
  }
  @Post('webhooks/singapay')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async webhook(@Req() request: RawBodyRequest<Request>) {
    if (!request.rawBody)
      throw new BadRequestException('Payload tidak tersedia.');
    const verified = await this.provider.verify(
      request.rawBody.toString('utf8'),
      request.headers,
    );
    const data = verified.payload.data as Record<string, unknown> | undefined;
    const transaction = data?.transaction as
      Record<string, unknown> | undefined;
    if (
      verified.type !== 'payment-link-transaction' &&
      transaction?.type !== 'pl'
    )
      return { received: true };
    const reference = paymentFacts(verified.payload.data).reference;
    if (!/^ILS-WS[0-9]+-[0-9]{6,}$/.test(reference)) return { received: true };
    const invoice = await this.service.invoiceById(reference);
    if (invoice) await this.service.syncInvoice(invoice);
    return { received: true };
  }
}
