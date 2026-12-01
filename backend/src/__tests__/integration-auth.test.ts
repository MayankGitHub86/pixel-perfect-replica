import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { app } from '../app';
import { config } from '../config';

vi.mock('../lib/db', () => ({
  prisma: {
    mailboxConnection: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    oAuthState: {
      create: vi.fn().mockResolvedValue({ id: 'state-1' }),
      findUnique: vi.fn().mockResolvedValue(null),
      delete: vi.fn().mockResolvedValue({}),
    },
  },
  checkDatabaseConnection: vi.fn().mockResolvedValue(true),
}));

vi.mock('../lib/redis', () => ({
  redis: { status: 'ready', ping: vi.fn().mockResolvedValue('PONG'), quit: vi.fn().mockResolvedValue('OK') },
  checkRedisConnection: vi.fn().mockResolvedValue(true),
}));

vi.mock('../lib/outlookSync', () => ({
  syncOutlookInbox: vi.fn().mockResolvedValue({ newIngested: 0, skipped: 0, errors: 0 }),
}));

describe('Integration Auth Middleware & Route Protection (Production Mode)', () => {
  const originalEnv = config.NODE_ENV;
  const originalKey = config.INTEGRATION_API_KEY;
  const VALID_KEY = 'a'.repeat(64);

  beforeEach(() => {
    (config as any).NODE_ENV = 'production';
    (config as any).INTEGRATION_API_KEY = VALID_KEY;
  });

  afterEach(() => {
    (config as any).NODE_ENV = originalEnv;
    (config as any).INTEGRATION_API_KEY = originalKey;
    vi.clearAllMocks();
  });

  describe('Server-to-server endpoint: POST /api/integrations/microsoft/sync', () => {
    it('returns 503 when INTEGRATION_API_KEY is not configured in production', async () => {
      (config as any).INTEGRATION_API_KEY = undefined;
      const res = await request(app).post('/api/integrations/microsoft/sync');
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('INTEGRATION_DISABLED');
    });

    it('returns 401 when API key header is missing', async () => {
      const res = await request(app).post('/api/integrations/microsoft/sync');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('returns 401 when API key is invalid (same length)', async () => {
      const res = await request(app)
        .post('/api/integrations/microsoft/sync')
        .set('Authorization', `Bearer ${'b'.repeat(64)}`);
      expect(res.status).toBe(401);
    });

    it('returns 401 safely when API key has different length (no timingSafeEqual throw)', async () => {
      const res = await request(app)
        .post('/api/integrations/microsoft/sync')
        .set('x-api-key', 'short-key');
      expect(res.status).toBe(401);
    });

    it('returns 401 safely when API key is empty or malformed', async () => {
      const res = await request(app)
        .post('/api/integrations/microsoft/sync')
        .set('Authorization', 'Bearer ');
      expect(res.status).toBe(401);
    });

    it('allows request with valid Bearer token', async () => {
      const res = await request(app)
        .post('/api/integrations/microsoft/sync')
        .set('Authorization', `Bearer ${VALID_KEY}`);
      expect(res.status).toBe(200);
    });

    it('allows request with valid x-api-key header', async () => {
      const res = await request(app)
        .post('/api/integrations/microsoft/sync')
        .set('x-api-key', VALID_KEY);
      expect(res.status).toBe(200);
    });
  });

  describe('Browser-facing & OAuth routes remain accessible without INTEGRATION_API_KEY', () => {
    it('GET /api/integrations/microsoft/status does not require INTEGRATION_API_KEY', async () => {
      const res = await request(app).get('/api/integrations/microsoft/status');
      expect(res.status).toBe(200);
      expect(res.body.state).toBe('not_connected');
      expect(JSON.stringify(res.body)).not.toContain(VALID_KEY);
    });

    it('GET /api/integrations/microsoft/connect initiates OAuth redirect without INTEGRATION_API_KEY', async () => {
      const res = await request(app).get('/api/integrations/microsoft/connect');
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('login.microsoftonline.com');
    });

    it('GET /api/integrations/microsoft/callback is exempt from API key but still enforces OAuth state/code', async () => {
      const res = await request(app).get('/api/integrations/microsoft/callback');
      expect(res.status).toBe(400);
    });
  });
});
