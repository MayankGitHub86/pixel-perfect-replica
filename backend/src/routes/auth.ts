import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/db';
import { config } from '../config';
import {
  clearFailedLoginAttempts,
  createSession,
  hashPassword,
  isLoginRateLimited,
  recordFailedLoginAttempt,
  revokeSession,
  SESSION_COOKIE_NAME,
  verifyPassword,
} from '../lib/authService';
import { requireAuth, requireRole } from '../middleware/auth';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const createUserSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(120),
  password: z.string().min(8).max(128),
  role: z.enum(['admin', 'recruiter', 'viewer']).default('recruiter'),
});

function getCookieOptions(expiresAt?: Date) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.NODE_ENV === 'production',
    path: '/',
    ...(expiresAt ? { expires: expiresAt } : {}),
  };
}

// POST /api/auth/login
authRouter.post('/login', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, password } = loginSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase().trim();
    const rateKey = `${req.ip || 'unknown'}:${normalizedEmail}`;

    if (await isLoginRateLimited(rateKey)) {
      res.status(429).json({
        error: {
          code: 'TOO_MANY_REQUESTS',
          message: 'Too many failed login attempts. Please try again in 15 minutes.',
          requestId: req.id,
        },
      });
      return;
    }

    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user || !user.isActive || !verifyPassword(password, user.passwordHash)) {
      await recordFailedLoginAttempt(rateKey);
      await prisma.auditLog.create({
        data: {
          actor: normalizedEmail,
          action: 'User login failed',
          related: normalizedEmail,
          entity: 'User',
          result: 'failure',
          requestId: String(req.id || ''),
        },
      }).catch(() => {});

      res.status(401).json({
        error: {
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
          requestId: req.id,
        },
      });
      return;
    }

    await clearFailedLoginAttempts(rateKey);
    const { token, expiresAt } = await createSession(user.id, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await prisma.auditLog.create({
      data: {
        actor: user.email,
        action: 'User logged in',
        related: user.id,
        entity: 'User',
        entityId: user.id,
        result: 'success',
        requestId: String(req.id || ''),
      },
    });

    res.cookie(SESSION_COOKIE_NAME, token, getCookieOptions(expiresAt));
    res.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
      expiresAt: expiresAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout
authRouter.post('/logout', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    if (typeof token === 'string' && token) {
      await revokeSession(token);
    }
    res.clearCookie(SESSION_COOKIE_NAME, getCookieOptions());
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me
authRouter.get('/me', requireAuth, async (req: Request, res: Response) => {
  if (!req.user) {
    res.status(401).json({
      error: { code: 'UNAUTHORIZED', message: 'Authentication required.', requestId: req.id },
    });
    return;
  }
  res.json({ user: req.user });
});

// POST /api/auth/users (admin only — no public self-registration)
authRouter.post('/users', requireAuth, requireRole('admin'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = createUserSchema.parse(req.body);
    const normalizedEmail = body.email.toLowerCase().trim();

    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      res.status(409).json({
        error: { code: 'CONFLICT', message: 'A user with this email already exists.', requestId: req.id },
      });
      return;
    }

    const created = await prisma.user.create({
      data: {
        email: normalizedEmail,
        name: body.name.trim(),
        passwordHash: hashPassword(body.password),
        role: body.role,
      },
      select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
    });

    await prisma.auditLog.create({
      data: {
        actor: req.user?.email || 'admin',
        action: `Created user ${created.email} (${created.role})`,
        related: created.id,
        entity: 'User',
        entityId: created.id,
        result: 'success',
        requestId: String(req.id || ''),
      },
    });

    res.status(201).json({ user: created });
  } catch (err) {
    next(err);
  }
});
