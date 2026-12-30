import { Controller, Get } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { HealthService } from './health.service.js';
@ApiTags('Health')
@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(private readonly health: HealthService) {}
  @Get('live') @ApiOkResponse({ description: 'Proses API hidup.' }) live() {
    return this.health.live();
  }
  @Get('ready')
  @ApiOkResponse({ description: 'MongoDB siap; ping di-cache lima detik.' })
  @ApiServiceUnavailableResponse({
    description: 'Koneksi database belum siap.',
  })
  ready() {
    return this.health.ready();
  }
}
