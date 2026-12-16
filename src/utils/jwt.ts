import jwt, { JsonWebTokenError, type SignOptions, TokenExpiredError } from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env';
import type { AuthenticatedUser } from '../types/express';
import { UnauthorizedError } from './errors';

const jwtPayloadSchema = z.object({
  userId: z.string().uuid(),
  email: z.string().email(),
  role: z.enum(['USER', 'ADMIN']),
});

/**
 * Signs a short-lived JWT access token for an authenticated user.
 */
export function signAccessToken(payload: AuthenticatedUser): string {
  const options: SignOptions = {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
  };

  return jwt.sign(payload, env.JWT_SECRET, options);
}

/**
 * Verifies a JWT access token and validates its embedded claims shape.
 */
export function verifyAccessToken(token: string): AuthenticatedUser {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    const parsed = jwtPayloadSchema.safeParse(decoded);

    if (!parsed.success) {
      throw new UnauthorizedError('Invalid authentication token payload');
    }

    return parsed.data;
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      throw error;
    }
    if (error instanceof TokenExpiredError) {
      throw new UnauthorizedError('Authentication token has expired', 'TOKEN_EXPIRED');
    }
    if (error instanceof JsonWebTokenError) {
      throw new UnauthorizedError('Invalid authentication token', 'INVALID_TOKEN');
    }
    throw new UnauthorizedError('Authentication failed');
  }
}

