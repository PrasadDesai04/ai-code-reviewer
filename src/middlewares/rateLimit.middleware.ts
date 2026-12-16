import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { isRedisReady, redis } from '../config/redis';
import { TooManyRequestsError } from '../utils/errors';

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}

/**
 * Atomic fixed-window counter script:
 * Increments key, sets expiration on first hit (or if TTL is missing),
 * and returns [currentCount, remainingTtlMs].
 */
const FIXED_WINDOW_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

/**
 * Creates an Express rate-limiting middleware backed by Redis.
 * Fails open gracefully if Redis is unconfigured or unreachable.
 */
export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const { windowMs, maxRequests, keyPrefix } = options;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!isRedisReady() || !redis) {
      next();
      return;
    }

    const clientIp = getClientIp(req);
    const key = `${keyPrefix}:${clientIp}`;

    try {
      const result = (await redis.eval(
        FIXED_WINDOW_LUA,
        1,
        key,
        String(windowMs),
      )) as [number, number];

      const currentCount = Number(result[0]);
      const ttlMs = Math.max(0, Number(result[1]));
      const resetSeconds = Math.ceil(ttlMs / 1000);
      const remaining = Math.max(0, maxRequests - currentCount);

      res.setHeader('RateLimit-Limit', String(maxRequests));
      res.setHeader('RateLimit-Remaining', String(remaining));
      res.setHeader('RateLimit-Reset', String(resetSeconds));

      if (currentCount > maxRequests) {
        res.setHeader('Retry-After', String(resetSeconds));
        next(
          new TooManyRequestsError(
            'Too many authentication requests, please try again later',
            {
              limit: maxRequests,
              windowSeconds: Math.ceil(windowMs / 1000),
              retryAfterSeconds: resetSeconds,
            },
          ),
        );
        return;
      }

      next();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.warn(`[RateLimit] Redis check failed (failing open): ${detail}`);
      next();
    }
  };
}

/**
 * Protects /api/v1/auth/* endpoints: max 10 requests per minute per IP.
 */
export const authRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  keyPrefix: 'rl:auth',
});

