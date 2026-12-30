import { SubscriptionGuard } from '../subscriptions/subscription.guard.js';
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Patch,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, type AuthRequest } from '../auth/auth.guard.js';
import {
  ConsignmentOptionsDto,
  CreateConsignmentDto,
  ListConsignmentsDto,
  UpdateConsignmentDraftDto,
  VoidConsignmentDto,
} from './consignments.dto.js';
import { ConsignmentsService } from './consignments.service.js';

@ApiTags('Consignments')
@ApiBearerAuth()
@UseGuards(AuthGuard, SubscriptionGuard)
@Controller('consignments')
export class ConsignmentsController {
  constructor(private readonly service: ConsignmentsService) {}

  @Get('options')
  @Header('Cache-Control', 'no-store')
  options(@Req() request: AuthRequest, @Query() query: ConsignmentOptionsDto) {
    return this.service.options(request.principal.user._id, query);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() request: AuthRequest, @Query() query: ListConsignmentsDto) {
    return this.service.list(request.principal.user._id, query);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  create(
    @Req() request: AuthRequest,
    @Body() dto: CreateConsignmentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.service.create(request.principal.user._id, dto, idempotencyKey);
  }

  @Get(':consignmentId')
  @Header('Cache-Control', 'no-store')
  get(
    @Req() request: AuthRequest,
    @Param('consignmentId') consignmentId: string,
  ) {
    return this.service.get(request.principal.user._id, consignmentId);
  }

  @Get(':consignmentId/receipt')
  @Header('Cache-Control', 'no-store')
  receipt(
    @Req() request: AuthRequest,
    @Param('consignmentId') consignmentId: string,
  ) {
    return this.service.receipt(request.principal.user._id, consignmentId);
  }

  @Post(':consignmentId/void')
  @Header('Cache-Control', 'no-store')
  voidConsignment(
    @Req() request: AuthRequest,
    @Param('consignmentId') consignmentId: string,
    @Body() dto: VoidConsignmentDto,
  ) {
    return this.service.voidConsignment(
      request.principal.user._id,
      consignmentId,
      dto,
    );
  }

  @Patch(':consignmentId')
  @Header('Cache-Control', 'no-store')
  updateDraft(
    @Req() request: AuthRequest,
    @Param('consignmentId') consignmentId: string,
    @Body() dto: UpdateConsignmentDraftDto,
  ) {
    return this.service.updateDraft(
      request.principal.user._id,
      consignmentId,
      dto,
    );
  }

  @Post(':consignmentId/confirm')
  @Header('Cache-Control', 'no-store')
  confirm(
    @Req() request: AuthRequest,
    @Param('consignmentId') consignmentId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.service.confirm(
      request.principal.user._id,
      consignmentId,
      idempotencyKey,
    );
  }
}
