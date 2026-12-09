import express from 'express';
import cors from 'cors';
import pinoHttp from 'pino-http';
import cookieParser from 'cookie-parser';

import { config } from './config';
import { logger } from './logger';
import { requestIdMiddleware } from './middleware/requestId';
import { errorHandler, notFoundHandler } from './middleware/error';
import { healthHandler, readyHandler } from './routes/health';
import { authRouter } from './routes/auth';
import { requireAuth } from './middleware/auth';
import { candidateRouter } from './routes/candidates';
import { applicationRouter } from './routes/applications';
import { emailRouter } from './routes/emails';
import { jobRouter } from './routes/jobs';
import { excelRouter } from './routes/excel';
import { integrationRouter } from './routes/integrations';
import { auditRouter } from './routes/audit';

export function createApp(): express.Application {
  const app = express();

  app.use(cookieParser());


  // CORS configuration for frontend
  const allowedOrigins = config.CORS_ORIGIN.split(',').map((o) => o.trim());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
          callback(null, true);
        } else {
          callback(new Error(`CORS origin ${origin} not permitted`));
        }
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '10mb' }));
  app.use(requestIdMiddleware);

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  if (config.NODE_ENV !== 'test') {
    app.use(
      pinoHttp({
        logger: logger as any,
        genReqId: (req) => req.id || req.headers['x-request-id']?.toString() || 'anonymous',
        customLogLevel: (req, res, err) => {
          if (res.statusCode >= 500 || err) return 'error';
          if (res.statusCode >= 400) return 'warn';
          return 'info';
        },
      })
    );
  }

  // Health and Readiness
  app.get('/api/health', healthHandler);
  app.get('/api/ready', readyHandler);

  // Authentication
  app.use('/api/auth', authRouter);

  // Business Domain APIs (protected by session authentication)
  app.use('/api/candidates', requireAuth, candidateRouter);
  app.use('/api/applications', requireAuth, applicationRouter);
  app.use('/api/emails', requireAuth, emailRouter);
  app.use('/api/jobs', requireAuth, jobRouter);
  app.use('/api/excel-sync', requireAuth, excelRouter);
  app.use('/api/integrations', integrationRouter);
  app.use('/api/audit-logs', requireAuth, auditRouter);

  // 404 and Centralized Error Handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();
export default app;
