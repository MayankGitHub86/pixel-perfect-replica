import crypto from 'crypto';
import { prisma } from './db';
import { redis } from './redis';

export const SESSION_COOKIE_NAME = 'recruitflow_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const SESSION_REFRESH_THRESHOLD_MS = 12 * 60 * 60 * 1000; // Refresh if < 12h remaining
const LOGIN_MAX_ATTEMPTS = 10;
const LOGIN_WINDOW_SEC = 15 * 60; // 15 minutes

const inMemoryRateLimit = new Map<string, { count: number; resetAt: number }>();

export type UserRole = 'admin' | 'recruiter' | 'viewer';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

/**
 * Hash a plaintext password with a random 16-byte salt using Node's built-in scrypt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

/**
 * Verify a plaintext password against a stored `salt:hash` string in constant time.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Check and increment failed login rate limit for a given key (IP + email).
 * Returns true if rate-limited.
 */
export async function isLoginRateLimited(key: string): Promise<boolean> {
  const redisKey = `recruitflow:ratelimit:login:${key}`;
  try {
    if (redis.status === 'ready') {
      const current = await redis.get(redisKey);
      return current !== null && parseInt(current, 10) >= LOGIN_MAX_ATTEMPTS;
    }
  } catch {
    // Fall back to in-memory limiter
  }
  const entry = inMemoryRateLimit.get(redisKey);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    inMemoryRateLimit.delete(redisKey);
    return false;
  }
  return entry.count >= LOGIN_MAX_ATTEMPTS;
}

export async function recordFailedLoginAttempt(key: string): Promise<void> {
  const redisKey = `recruitflow:ratelimit:login:${key}`;
  try {
    if (redis.status === 'ready') {
      const count = await redis.incr(redisKey);
      if (count === 1) {
        await redis.expire(redisKey, LOGIN_WINDOW_SEC);
      }
      return;
    }
  } catch {
    // Fall back to in-memory limiter
  }
  const now = Date.now();
  const entry = inMemoryRateLimit.get(redisKey);
  if (!entry || now > entry.resetAt) {
    inMemoryRateLimit.set(redisKey, { count: 1, resetAt: now + LOGIN_WINDOW_SEC * 1000 });
  } else {
    entry.count += 1;
  }
}

export async function clearFailedLoginAttempts(key: string): Promise<void> {
  const redisKey = `recruitflow:ratelimit:login:${key}`;
  inMemoryRateLimit.delete(redisKey);
  try {
    if (redis.status === 'ready') {
      await redis.del(redisKey);
    }
  } catch {
    // Ignore
  }
}

export async function createSession(
  userId: string,
  meta: { ipAddress?: string; userAgent?: string } = {}
): Promise<{ token: string; expiresAt: Date }> {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await prisma.userSession.create({
    data: {
      userId,
      tokenHash,
      expiresAt,
      ipAddress: meta.ipAddress?.slice(0, 128),
      userAgent: meta.userAgent?.slice(0, 256),
    },
  });

  return { token, expiresAt };
}

export async function validateAndRefreshSession(
  rawToken: string
): Promise<{ user: AuthenticatedUser; expiresAt: Date; refreshed: boolean } | null> {
  const tokenHash = hashSessionToken(rawToken);
  const session = await prisma.userSession.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!session) return null;

  const now = Date.now();
  if (session.expiresAt.getTime() <= now || !session.user.isActive) {
    await prisma.userSession.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }

  let expiresAt = session.expiresAt;
  let refreshed = false;
  if (session.expiresAt.getTime() - now < SESSION_REFRESH_THRESHOLD_MS) {
    expiresAt = new Date(now + SESSION_TTL_MS);
    refreshed = true;
    await prisma.userSession
      .update({
        where: { id: session.id },
        data: { expiresAt, lastUsedAt: new Date() },
      })
      .catch(() => {});
  }

  return {
    user: {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      role: (session.user.role as UserRole) || 'recruiter',
    },
    expiresAt,
    refreshed,
  };
}

export async function revokeSession(rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  await prisma.userSession.deleteMany({ where: { tokenHash } });
}
