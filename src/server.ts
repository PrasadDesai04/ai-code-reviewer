import type { Server } from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { disconnectPrisma } from './config/prisma';
import { disconnectRedis } from './config/redis';

const app = createApp();

const server: Server = app.listen(env.PORT, () => {
  console.log(`Server listening on port ${env.PORT} (${env.NODE_ENV})`);
});

let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  console.log(`Received ${signal}. Starting graceful shutdown...`);

  const forceExitTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out; forcing exit.');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close(async (closeError) => {
    if (closeError) {
      console.error('Error closing HTTP server:', closeError);
    }

    try {
      await Promise.all([disconnectPrisma(), disconnectRedis()]);
      console.log('Database and Redis connections closed.');
      process.exit(closeError ? 1 : 0);
    } catch (shutdownError) {
      console.error('Error closing connections:', shutdownError);
      process.exit(1);
    }
  });
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  void shutdown('uncaughtException');
});

