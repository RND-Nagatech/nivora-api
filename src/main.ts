import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
const logger = new ConsoleLogger('Bootstrap');
logger.log('Starting NIVORA API...');
// Dynamic import keeps configuration/module failures inside this error boundary.
try {
  const { bootstrap } = await import('./bootstrap.js');
  await bootstrap();
} catch (error) {
  logger.error(
    error instanceof Error &&
      error.message.startsWith('Konfigurasi environment tidak valid:')
      ? error.message
      : 'API gagal dimulai. Periksa konfigurasi environment, koneksi MongoDB dan port. Listener belum siap.',
  );
  process.exitCode = 1;
}
