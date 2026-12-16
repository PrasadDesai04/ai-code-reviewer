import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { deleteCacheKey, getCachedJson, setCachedJson } from '../utils/cache';
import { ConflictError, NotFoundError, UnauthorizedError } from '../utils/errors';
import { signAccessToken } from '../utils/jwt';
import type { LoginInput, RegisterInput } from '../utils/schemas';

const USER_PROFILE_CACHE_TTL_SECONDS = 5 * 60;

const cachedUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string().nullable(),
  role: z.enum(['USER', 'ADMIN']),
  createdAt: z.coerce.date(),
});

function getUserCacheKey(userId: string): string {
  return `auth:user:${userId}`;
}

const publicUserSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  createdAt: true,
} as const;

export interface PublicUser {
  id: string;
  email: string;
  name: string | null;
  role: 'USER' | 'ADMIN';
  createdAt: Date;
}

export interface AuthResult {
  user: PublicUser;
  accessToken: string;
}

/**
 * Registers a new user account and issues an initial JWT access token.
 */
export async function registerUser(input: RegisterInput): Promise<AuthResult> {
  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });

  if (existing) {
    throw new ConflictError('An account with this email already exists');
  }

  const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_SALT_ROUNDS);

  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash,
      name: input.name ?? null,
    },
    select: publicUserSelect,
  });

  const accessToken = signAccessToken({
    userId: user.id,
    email: user.email,
    role: user.role,
  });

  return { user, accessToken };
}

/**
 * Authenticates an existing user by email and password.
 */
export async function loginUser(input: LoginInput): Promise<AuthResult> {
  const userRecord = await prisma.user.findUnique({
    where: { email: input.email },
    select: {
      ...publicUserSelect,
      passwordHash: true,
    },
  });

  if (!userRecord) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const isPasswordValid = await bcrypt.compare(input.password, userRecord.passwordHash);
  if (!isPasswordValid) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const user: PublicUser = {
    id: userRecord.id,
    email: userRecord.email,
    name: userRecord.name,
    role: userRecord.role,
    createdAt: userRecord.createdAt,
  };

  const accessToken = signAccessToken({
    userId: user.id,
    email: user.email,
    role: user.role,
  });

  return { user, accessToken };
}

/**
 * Fetches the authenticated user's profile using cache-aside (5-minute TTL).
 */
export async function getCurrentUser(userId: string): Promise<PublicUser> {
  const cacheKey = getUserCacheKey(userId);
  const cachedUser = await getCachedJson(cacheKey, cachedUserSchema);
  if (cachedUser) {
    return cachedUser;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: publicUserSelect,
  });

  if (!user) {
    throw new NotFoundError('User account not found');
  }

  await setCachedJson(cacheKey, user, USER_PROFILE_CACHE_TTL_SECONDS);
  return user;
}

/**
 * Invalidates the cached user profile after profile or role updates.
 */
export async function invalidateUserCache(userId: string): Promise<void> {
  await deleteCacheKey(getUserCacheKey(userId));
}

