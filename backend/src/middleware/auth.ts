// backend/src/middleware/auth.ts
// Security middleware for integration endpoints.
//
// In development and test: all requests are allowed (no token required).
// In production: requests must present a valid INTEGRATION_API_KEY in the
//   Authorization header as "Bearer <key>" OR in the x-api-key header.
//   This key is set via the INTEGRATION_API_KEY environment variable.
//   The OAuth callback route (/microsoft/callback) is exempt from key
//   verification because it is called by Microsoft, not the recruiter.

import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { config } from '../config';

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export function integrationAuthMiddleware(req: Request, res: Response, next: NextFunction) {
  // Always allow in dev/test.
  if (config.NODE_ENV === 'development' || config.NODE_ENV === 'test') {
    return next();
  }

  // OAuth callback is called by Microsoft — exempt from API key check.
  if (req.path === '/microsoft/callback') {
    return next();
  }

  const apiKey = config.INTEGRATION_API_KEY;

  // If no key is configured, block all production integration requests.
  if (!apiKey) {
    res.status(503).json({
      error: {
        code: 'INTEGRATION_DISABLED',
        message:
          'Integration API key is not configured. Set INTEGRATION_API_KEY in environment variables.',
      },
    });
    return;
  }

  // Accept key from Authorization: Bearer <key> or x-api-key: <key>.
  const bearerMatch = (req.headers.authorization ?? '').match(/^Bearer (.+)$/i);
  const provided = bearerMatch ? bearerMatch[1] : (req.headers['x-api-key'] as string | undefined) ?? '';

  if (!provided || !timingSafeEqual(provided, apiKey)) {
    res.status(401).json({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Missing or invalid API key for integration endpoint.',
      },
    });
    return;
  }

  next();
}

