import { SubscriptionGuard } from '../subscriptions/subscription.guard.js';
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
import {
  CreateInspectionDto,
  InspectionBatchParam,
  InspectionListDto,
  InspectionReturnParam,
  ReceiveInspectionReturnDto,
} from './inspections.dto.js';
import { InspectionsService } from './inspections.service.js';
@ApiTags('Inspections')
@ApiBearerAuth()
@UseGuards(AuthGuard, SubscriptionGuard)
@Controller('inspections')
export class InspectionsController {
  constructor(private readonly service: InspectionsService) {}
  @Get('stores') @Header('Cache-Control', 'no-store') stores(
    @Req() req: AuthRequest,
    @Query() query: InspectionListDto,
  ) {
    return this.service.list(req.principal.user._id, 'stores', query);
  }
  @Get('batches') @Header('Cache-Control', 'no-store') batches(
    @Req() req: AuthRequest,
    @Query() query: InspectionListDto,
  ) {
    return this.service.list(req.principal.user._id, 'batches', query);
  }
  @Get('batches/:id') @Header('Cache-Control', 'no-store') batch(
    @Req() req: AuthRequest,
    @Param() param: InspectionBatchParam,
  ) {
    return this.service.batch(req.principal.user._id, param.id);
  }
  @Get('returns') @Header('Cache-Control', 'no-store') returns(
    @Req() req: AuthRequest,
    @Query() query: InspectionListDto,
  ) {
    return this.service.list(req.principal.user._id, 'returns', query);
  }
  @Get('completed') @Header('Cache-Control', 'no-store') completed(
    @Req() req: AuthRequest,
    @Query() query: InspectionListDto,
  ) {
    return this.service.history(req.principal.user._id, query);
  }
  @Get(':id/receipt') @Header('Cache-Control', 'no-store') receipt(
    @Req() req: AuthRequest,
    @Param('id') id: string,
  ) {
    return this.service.receipt(req.principal.user._id, id);
  }
  @Post('returns/:id/receive') receive(
    @Req() req: AuthRequest,
    @Param() param: InspectionReturnParam,
    @Body() input: ReceiveInspectionReturnDto,
  ) {
    return this.service.receive(req.principal.user._id, param.id, input);
  }
  @Post() @Header('Cache-Control', 'no-store') create(
    @Req() req: AuthRequest,
    @Body() input: CreateInspectionDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.create(req.principal.user._id, input, key);
  }
}
