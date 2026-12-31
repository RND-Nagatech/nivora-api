import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { mediaMaxSizeBytes } from '../../config/environment.js';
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
  UseInterceptors,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, type AuthRequest } from '../auth/auth.guard.js';
import { StoreInputDto, StoreUpdateDto } from './stores.dto.js';
import { StoresService } from './stores.service.js';

@ApiTags('Stores')
@ApiBearerAuth()
@UseGuards(AuthGuard, SubscriptionGuard)
@Controller('stores')
export class StoresController {
  constructor(private readonly stores: StoresService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Req() req: AuthRequest,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    return this.stores.list(req.principal.user._id, status, search);
  }
  @Post()
  @Header('Cache-Control', 'no-store')
  create(@Req() req: AuthRequest, @Body() body: StoreInputDto) {
    return this.stores.create(req.principal.user._id, body);
  }
  @Get(':storeId')
  @Header('Cache-Control', 'no-store')
  get(@Req() req: AuthRequest, @Param('storeId') id: string) {
    return this.stores.get(req.principal.user._id, id);
  }
  @Patch(':storeId')
  @Header('Cache-Control', 'no-store')
  update(
    @Req() req: AuthRequest,
    @Param('storeId') id: string,
    @Body() body: StoreUpdateDto,
  ) {
    return this.stores.update(req.principal.user._id, id, body);
  }
  @Post(':storeId/photo')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: mediaMaxSizeBytes(), files: 1 },
    }),
  )
  upload(
    @Req() req: AuthRequest,
    @Param('storeId') id: string,
    @UploadedFile() file?: { buffer: Buffer; size: number; mimetype: string },
  ) {
    return this.stores.uploadPhoto(req.principal.user._id, id, file);
  }
  @Get(':storeId/photo')
  async photo(
    @Req() req: AuthRequest,
    @Param('storeId') id: string,
    @Res() response: Response,
  ) {
    const photo = await this.stores.photo(req.principal.user._id, id);
    response.setHeader('Content-Type', photo.contentType);
    response.setHeader('Cache-Control', 'no-store');
    response.send(photo.bytes);
  }
  @Delete(':storeId/photo')
  @Header('Cache-Control', 'no-store')
  removePhoto(@Req() req: AuthRequest, @Param('storeId') id: string) {
    return this.stores.removePhoto(req.principal.user._id, id);
  }
  @Post(':storeId/archive')
  @Header('Cache-Control', 'no-store')
  archive(@Req() req: AuthRequest, @Param('storeId') id: string) {
    return this.stores.archive(req.principal.user._id, id);
  }
}
