import { describe, expect, it, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../app';
import {
  hashPassword,
  verifyPassword,
  hashSessionToken,
  SESSION_COOKIE_NAME,
} from '../lib/authService';
import { prisma } from '../lib/db';

const mockEmailQueueAdd = vi.fn().mockResolvedValue({});
const mockExcelQueueAdd = vi.fn().mockResolvedValue({});

vi.mock('../lib/queue', () => ({
  emailProcessingQueue: { add: (...args: any[]) => mockEmailQueueAdd(...args) },
  excelSyncQueue: { add: (...args: any[]) => mockExcelQueueAdd(...args) },
}));

vi.mock('../lib/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    userSession: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    mailboxConnection: {
      deleteMany: vi.fn(),
      findFirst: vi.fn(),
    },
    processingJob: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
    candidate: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
  },
  checkDatabaseConnection: vi.fn().mockResolvedValue(true),
}));

vi.mock('../lib/redis', () => ({
  redis: { status: 'end', ping: vi.fn(), get: vi.fn(), incr: vi.fn(), expire: vi.fn(), del: vi.fn() },
  checkRedisConnection: vi.fn().mockResolvedValue(true),
}));

describe('Recruiter Authentication, RBAC, and Security Headers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (prisma.auditLog.create as any).mockResolvedValue({});
  });

  it('hashes and verifies passwords securely using scrypt', () => {
    const hash = hashPassword('StrongPass!2026');
    expect(hash).toContain(':');
    expect(verifyPassword('StrongPass!2026', hash)).toBe(true);
    expect(verifyPassword('WrongPass', hash)).toBe(false);
    expect(verifyPassword('StrongPass!2026', 'malformed')).toBe(false);
  });

  it('sets baseline security headers on responses', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });

  it('rejects unauthenticated requests when auth is enforced', async () => {
    const res = await request(app).get('/api/auth/me').set('x-test-require-auth', 'true');
    expect(res.status).toBe(401);
  });

  it('logs in valid user, sets HttpOnly session cookie, and returns /api/auth/me', async () => {
    const passwordHash = hashPassword('Recruiter#123');
    (prisma.user.findUnique as any).mockResolvedValue({
      id: 'user-1',
      email: 'recruiter@company.com',
      name: 'Alice Recruiter',
      passwordHash,
      role: 'recruiter',
      isActive: true,
    });
    (prisma.userSession.create as any).mockResolvedValue({ id: 'sess-1' });
    (prisma.user.update as any).mockResolvedValue({});

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'recruiter@company.com', password: 'Recruiter#123' });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user).toEqual({
      id: 'user-1',
      email: 'recruiter@company.com',
      name: 'Alice Recruiter',
      role: 'recruiter',
    });

    const cookies = loginRes.headers['set-cookie'] as unknown as string[];
    expect(cookies?.some((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`) && c.includes('HttpOnly'))).toBe(true);
  });

  it('rate-limits repeated failed login attempts with 429', async () => {
    (prisma.user.findUnique as any).mockResolvedValue(null);

    for (let i = 0; i < 10; i++) {
      const r = await request(app)
        .post('/api/auth/login')
        .send({ email: 'ratelimit-test@company.com', password: 'bad' });
      expect(r.status).toBe(401);
    }

    const blocked = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ratelimit-test@company.com', password: 'bad' });
    expect(blocked.status).toBe(429);
  });

  it('enforces RBAC: blocks viewer from mutating candidates and blocks recruiter from creating users', async () => {
    const rawToken = 'test-session-token';
    const tokenHash = hashSessionToken(rawToken);

    (prisma.userSession.findUnique as any).mockResolvedValueOnce({
      id: 's1',
      tokenHash,
      expiresAt: new Date(Date.now() + 20 * 3600 * 1000),
      user: { id: 'u-viewer', email: 'viewer@company.com', name: 'Viewer', role: 'viewer', isActive: true },
    });

    const patchRes = await request(app)
      .patch('/api/candidates/cand-1')
      .set('Cookie', [`${SESSION_COOKIE_NAME}=${rawToken}`])
      .send({ name: 'Changed' });
    expect(patchRes.status).toBe(403);

    (prisma.userSession.findUnique as any).mockResolvedValueOnce({
      id: 's2',
      tokenHash,
      expiresAt: new Date(Date.now() + 20 * 3600 * 1000),
      user: { id: 'u-rec', email: 'rec@company.com', name: 'Recruiter', role: 'recruiter', isActive: true },
    });

    const createUserRes = await request(app)
      .post('/api/auth/users')
      .set('Cookie', [`${SESSION_COOKIE_NAME}=${rawToken}`])
      .send({ email: 'new@company.com', name: 'New', password: 'Password123', role: 'recruiter' });
    expect(createUserRes.status).toBe(403);
  });

  it('disconnects Microsoft mailbox cleanly via POST /api/integrations/microsoft/disconnect', async () => {
    (prisma.mailboxConnection.deleteMany as any).mockResolvedValue({ count: 1 });
    const res = await request(app).post('/api/integrations/microsoft/disconnect');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, removedConnections: 1 });
    expect(prisma.mailboxConnection.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('rejects expired sessions with 401 and deletes the expired session record', async () => {
    const expiredToken = 'expired-session-token';
    (prisma.userSession.findUnique as any).mockResolvedValueOnce({
      id: 'sess-expired',
      tokenHash: hashSessionToken(expiredToken),
      expiresAt: new Date(Date.now() - 60_000),
      user: { id: 'u1', email: 'rec@company.com', name: 'Rec', role: 'recruiter', isActive: true },
    });
    (prisma.userSession.delete as any).mockResolvedValueOnce({});

    const res = await request(app)
      .get('/api/auth/me')
      .set('Cookie', [`${SESSION_COOKIE_NAME}=${expiredToken}`]);

    expect(res.status).toBe(401);
    expect(prisma.userSession.delete).toHaveBeenCalledWith({ where: { id: 'sess-expired' } });
  });

  it('logs out and revokes session cookie via POST /api/auth/logout', async () => {
    (prisma.userSession.deleteMany as any).mockResolvedValueOnce({ count: 1 });
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', [`${SESSION_COOKIE_NAME}=active-tok`]);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(prisma.userSession.deleteMany).toHaveBeenCalledWith({
      where: { tokenHash: hashSessionToken('active-tok') },
    });
  });

  it('re-enqueues retried jobs into BullMQ via POST /api/jobs/:id/retry', async () => {
    (prisma.processingJob.findUnique as any).mockResolvedValueOnce({
      id: 'job-1',
      type: 'email_ingest',
      related: 'Resume',
      emailId: 'email-123',
      attempts: 1,
    });
    (prisma.processingJob.update as any).mockResolvedValueOnce({
      id: 'job-1',
      type: 'email_ingest',
      related: 'Resume',
      emailId: 'email-123',
      status: 'queued',
      attempts: 2,
      startedAt: null,
      completedAt: null,
      lastError: null,
      nextRetryAt: null,
    });

    const res = await request(app).post('/api/jobs/job-1/retry');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('queued');
    expect(mockEmailQueueAdd).toHaveBeenCalledWith('process-email', expect.objectContaining({ emailId: 'email-123' }));
  });
});
