import { prisma } from '../config/prisma';
import { pingRedis } from '../config/redis';
import { ServiceUnavailableError } from '../utils/errors';

export interface HealthStatus {
  status: 'ok';
  database: 'connected';
  redis: 'connected' | 'disconnected' | 'disabled';
  uptimeSeconds: number;
  timestamp: string;
}

/**
 * Verifies database connectivity and reports optional Redis readiness.
 */
export async function checkHealth(): Promise<HealthStatus> {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    throw new ServiceUnavailableError('Database connection check failed');
  }

  const redisStatus = await pingRedis();

  return {
    status: 'ok',
    database: 'connected',
    redis: redisStatus,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  };
}

