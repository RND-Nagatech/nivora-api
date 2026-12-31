import { SubscriptionGuard } from '../subscriptions/subscription.guard.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { mediaMaxSizeBytes } from '../../config/environment.js';
import { AuthGuard, type AuthRequest } from '../auth/auth.guard.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import {
  CreateProductDto,
  CreateWorkspaceDto,
  UpdateWorkspaceDto,
  UpdateReceiptProfileDto,
  UpdateProductDto,
} from './products.dto.js';
import { ProductsService } from './products.service.js';

@ApiTags('Workspaces')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('workspaces')
export class WorkspacesController {
  constructor(
    private readonly service: ProductsService,
    private readonly subscriptions: SubscriptionsService,
  ) {}
  @Get('current')
  @Header('Cache-Control', 'no-store')
  current(@Req() request: AuthRequest) {
    return this.service.currentWorkspace(request.principal.user._id);
  }
  @Post()
  @Header('Cache-Control', 'no-store')
  create(@Req() request: AuthRequest, @Body() dto: CreateWorkspaceDto) {
    return this.service.createWorkspace(request.principal.user._id, dto);
  }
  @Patch('current')
  @Header('Cache-Control', 'no-store')
  update(@Req() request: AuthRequest, @Body() dto: UpdateWorkspaceDto) {
    return this.service.updateWorkspace(request.principal.user._id, dto);
  }
  @Patch('current/receipt')
  @Header('Cache-Control', 'no-store')
  updateReceipt(
    @Req() request: AuthRequest,
    @Body() dto: UpdateReceiptProfileDto,
  ) {
    return this.service.updateReceiptProfile(request.principal.user._id, dto);
  }
  @Post('current/logo')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('logo', {
      limits: { fileSize: mediaMaxSizeBytes(), files: 1 },
    }),
  )
  uploadLogo(
    @Req() request: AuthRequest,
    @UploadedFile() file?: { buffer: Buffer; size: number; mimetype: string },
  ) {
    return this.subscriptions
      .assertFeature(request.principal.user._id, 'workspaceLogo')
      .then(() => this.service.uploadLogo(request.principal.user._id, file));
  }
  @Get('current/logo')
  async logo(@Req() request: AuthRequest, @Res() response: Response) {
    const logo = await this.service.logo(request.principal.user._id);
    response.setHeader('Content-Type', logo.contentType);
    response.setHeader('Cache-Control', 'no-store');
    response.send(logo.bytes);
  }
  @Delete('current/logo')
  @Header('Cache-Control', 'no-store')
  removeLogo(@Req() request: AuthRequest) {
    return this.subscriptions
      .assertFeature(request.principal.user._id, 'workspaceLogo')
      .then(() => this.service.removeLogo(request.principal.user._id));
  }
}

@ApiTags('Products')
@ApiBearerAuth()
@UseGuards(AuthGuard, SubscriptionGuard)
@Controller('products')
export class ProductsController {
  constructor(private readonly service: ProductsService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Req() request: AuthRequest,
    @Query()
    query: { search?: string; status?: string; page?: string; limit?: string },
  ) {
    return this.service.list(request.principal.user._id, query);
  }
  @Post()
  @Header('Cache-Control', 'no-store')
  create(@Req() request: AuthRequest, @Body() dto: CreateProductDto) {
    return this.service.create(request.principal.user._id, dto);
  }
  @Get(':productId')
  @Header('Cache-Control', 'no-store')
  get(@Req() request: AuthRequest, @Param('productId') productId: string) {
    return this.service.get(request.principal.user._id, productId);
  }
  @Patch(':productId')
  @Header('Cache-Control', 'no-store')
  update(
    @Req() request: AuthRequest,
    @Param('productId') productId: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.service.update(request.principal.user._id, productId, dto);
  }
  @Post(':productId/archive')
  @Header('Cache-Control', 'no-store')
  archive(@Req() request: AuthRequest, @Param('productId') productId: string) {
    return this.service.archive(request.principal.user._id, productId);
  }
  @Post(':productId/photo')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: mediaMaxSizeBytes(), files: 1 },
    }),
  )
  upload(
    @Req() request: AuthRequest,
    @Param('productId') productId: string,
    @UploadedFile() file?: { buffer: Buffer; size: number; mimetype: string },
  ) {
    return this.service.uploadPhoto(
      request.principal.user._id,
      productId,
      file,
    );
  }
  @Get(':productId/photo')
  async photo(
    @Req() request: AuthRequest,
    @Param('productId') productId: string,
    @Res() response: Response,
  ) {
    const photo = await this.service.photo(
      request.principal.user._id,
      productId,
    );
    response.setHeader('Content-Type', photo.contentType);
    response.setHeader('Cache-Control', 'no-store');
    response.send(photo.bytes);
  }
}
