import type { z } from 'zod';
import { isRedisReady, redis } from '../config/redis';

/**
 * Reads and validates a JSON payload from Redis.
 * Returns null on cache miss, validation failure, or Redis unavailability.
 */
export async function getCachedJson<T>(key: string, schema: z.ZodType<T>): Promise<T | null> {
  if (!isRedisReady() || !redis) {
    return null;
  }

  try {
    const raw = await redis.get(key);
    if (!raw) {
      return null;
    }

    const parsed = schema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      // Evict corrupted or incompatible cached payload
      void redis.del(key).catch(() => undefined);
      return null;
    }

    return parsed.data;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn(`[Cache] Read failed for "${key}": ${detail}`);
    return null;
  }
}

/**
 * Stores a JSON-serializable payload in Redis with an explicit TTL (in seconds).
 * Swallows errors so callers degrade gracefully to the primary datastore.
 */
export async function setCachedJson(
  key: string,
  value: unknown,
  ttlSeconds: number,
): Promise<void> {
  if (!isRedisReady() || !redis) {
    return;
  }

  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn(`[Cache] Write failed for "${key}": ${detail}`);
  }
}

/**
 * Deletes a cached key from Redis, ignoring errors on fallback.
 */
export async function deleteCacheKey(key: string): Promise<void> {
  if (!isRedisReady() || !redis) {
    return;
  }

  try {
    await redis.del(key);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn(`[Cache] Delete failed for "${key}": ${detail}`);
  }
}

