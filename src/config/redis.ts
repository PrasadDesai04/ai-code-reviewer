import Redis, { type RedisOptions } from 'ioredis';
import { env } from './env';

const globalForRedis = globalThis as unknown as {
  redis: Redis | null | undefined;
};

let lastErrorLogAt = 0;
const ERROR_LOG_THROTTLE_MS = 10_000;

function logRedisWarning(message: string, error?: unknown): void {
  const now = Date.now();
  if (now - lastErrorLogAt < ERROR_LOG_THROTTLE_MS) {
    return;
  }
  lastErrorLogAt = now;
  const detail = error instanceof Error ? error.message : String(error ?? '');
  console.warn(`[Redis] ${message}${detail ? `: ${detail}` : ''}`);
}

function createRedisClient(): Redis | null {
  if (!env.REDIS_URL) {
    console.warn('[Redis] REDIS_URL not set; running with Redis features in graceful fallback mode.');
    return null;
  }

  const parsedUrl = new URL(env.REDIS_URL);
  const isTls = parsedUrl.protocol === 'rediss:';

  const options: RedisOptions = {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 5_000,
    retryStrategy: (times: number): number => Math.min(times * 250, 5_000),
    ...(isTls
      ? {
          tls: {
            servername: parsedUrl.hostname,
            rejectUnauthorized: true,
          },
        }
      : {}),
  };

  const client = new Redis(env.REDIS_URL, options);

  client.on('ready', () => {
    lastErrorLogAt = 0;
    console.log(`[Redis] Connected (${isTls ? 'TLS' : 'TCP'})`);
  });

  client.on('error', (err) => {
    logRedisWarning('Connection error (falling back gracefully)', err);
  });

  return client;
}

/**
 * Shared Redis client singleton (or null if REDIS_URL is unconfigured).
 */
export const redis: Redis | null =
  globalForRedis.redis !== undefined ? globalForRedis.redis : createRedisClient();

if (env.NODE_ENV !== 'production') {
  globalForRedis.redis = redis;
}

/**
 * Returns true when the Redis client exists and has an active ready connection.
 */
export function isRedisReady(): boolean {
  return redis !== null && redis.status === 'ready';
}

/**
 * Probes Redis connectivity without throwing on failure.
 */
export async function pingRedis(): Promise<'connected' | 'disconnected' | 'disabled'> {
  if (!redis) {
    return 'disabled';
  }
  if (redis.status !== 'ready') {
    return 'disconnected';
  }

  try {
    await redis.ping();
    return 'connected';
  } catch {
    return 'disconnected';
  }
}

/**
 * Gracefully closes the Redis connection on process shutdown.
 */
export async function disconnectRedis(): Promise<void> {
  if (!redis) {
    return;
  }

  try {
    if (redis.status === 'ready' || redis.status === 'connect' || redis.status === 'connecting') {
      await redis.quit();
    } else {
      redis.disconnect();
    }
  } catch {
    redis.disconnect();
  }
}

