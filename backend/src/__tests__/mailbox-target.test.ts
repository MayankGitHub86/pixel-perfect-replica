import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { config } from '../config';
import { getMailboxGraphBaseUrl, syncOutlookInbox } from '../lib/outlookSync';
import { getCleanEmailBody } from '../lib/emailService';
import { prisma } from '../lib/db';

vi.mock('../lib/db', () => ({
  prisma: {
    mailboxConnection: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
    },
    emailMessage: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    processingJob: {
      create: vi.fn(),
    },
    attachment: {
      create: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
  },
}));

vi.mock('../lib/crypto', () => ({
  decrypt: vi.fn().mockReturnValue('fake-graph-token'),
  encrypt: vi.fn().mockReturnValue('encrypted'),
}));

vi.mock('../lib/tokenRefresh', () => ({
  refreshAccessToken: vi.fn(),
}));

vi.mock('../lib/attachmentService', () => ({
  validateAttachment: vi.fn().mockReturnValue({ valid: true }),
  saveAttachmentFile: vi.fn().mockResolvedValue('saved/cv.pdf'),
}));

vi.mock('../lib/queue', () => ({
  enqueueEmailJob: vi.fn().mockResolvedValue(undefined),
}));

describe('Configurable Microsoft Mailbox Target (/me vs /users/{mailbox})', () => {
  const originalMailboxUser = config.MICROSOFT_MAILBOX_USER;
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    const conn = {
      id: 'mb-1',
      emailAddress: 'service@company.com',
      accessToken: 'enc-access',
      refreshToken: 'enc-refresh',
      tokenExpiresAt: new Date(Date.now() + 3600_000),
    };
    (prisma.mailboxConnection.findFirst as any).mockResolvedValue(conn);
    (prisma.mailboxConnection.findUnique as any).mockResolvedValue(conn);
    (prisma.emailMessage.findUnique as any).mockResolvedValue(null);
    (prisma.emailMessage.create as any).mockResolvedValue({ id: 'email-rec-1' });
    (prisma.processingJob.create as any).mockResolvedValue({ id: 'job-1' });
    (prisma.attachment.create as any).mockResolvedValue({ id: 'att-rec-1' });
    (prisma.auditLog.create as any).mockResolvedValue({});
  });

  afterEach(() => {
    (config as any).MICROSOFT_MAILBOX_USER = originalMailboxUser;
    global.fetch = originalFetch;
  });

  it('uses /me when MICROSOFT_MAILBOX_USER is unset or blank', () => {
    expect(getMailboxGraphBaseUrl(undefined)).toBe('https://graph.microsoft.com/v1.0/me');
    expect(getMailboxGraphBaseUrl('   ')).toBe('https://graph.microsoft.com/v1.0/me');
  });

  it('uses URL-encoded /users/{mailbox} when MICROSOFT_MAILBOX_USER is set', () => {
    expect(getMailboxGraphBaseUrl('recruitment@company.com')).toBe(
      'https://graph.microsoft.com/v1.0/users/recruitment%40company.com'
    );
  });

  it('syncOutlookInbox polls /me folders and downloads attachments when MICROSOFT_MAILBOX_USER is unset', async () => {
    (config as any).MICROSOFT_MAILBOX_USER = undefined;
    const requestedUrls: string[] = [];

    global.fetch = vi.fn(async (url: any) => {
      const u = String(url);
      requestedUrls.push(u);
      if (u.includes('/mailFolders/')) {
        return {
          ok: true,
          json: async () => ({
            value: [
              {
                id: 'msg-1',
                subject: 'CV',
                from: { emailAddress: { address: 'applicant@example.com' } },
                receivedDateTime: '2026-12-01T00:00:00Z',
                hasAttachments: true,
              },
            ],
          }),
        } as any;
      }
      if (u.endsWith('/attachments?$select=id,name,contentType,size,isInline')) {
        return {
          ok: true,
          json: async () => ({
            value: [{ id: 'att-1', name: 'cv.pdf', contentType: 'application/pdf', size: 1024, isInline: false }],
          }),
        } as any;
      }
      return {
        ok: true,
        json: async () => ({ contentBytes: Buffer.from('%PDF-1.4').toString('base64') }),
      } as any;
    }) as any;

    await syncOutlookInbox({ folderId: 'Inbox', batchSize: 5 });

    expect(requestedUrls[0]).toMatch(/^https:\/\/graph\.microsoft\.com\/v1\.0\/me\/mailFolders\/Inbox\/messages/);
    expect(requestedUrls[1]).toMatch(/^https:\/\/graph\.microsoft\.com\/v1\.0\/me\/messages\/msg-1\/attachments\?/);
    expect(requestedUrls[2]).toBe('https://graph.microsoft.com/v1.0/me/messages/msg-1/attachments/att-1');
  });

  it('syncOutlookInbox polls /users/{mailbox} folders and downloads attachments when MICROSOFT_MAILBOX_USER is set', async () => {
    (config as any).MICROSOFT_MAILBOX_USER = 'recruitment@company.com';
    const requestedUrls: string[] = [];

    global.fetch = vi.fn(async (url: any) => {
      const u = String(url);
      requestedUrls.push(u);
      if (u.includes('/mailFolders/')) {
        return {
          ok: true,
          json: async () => ({
            value: [
              {
                id: 'msg-2',
                subject: 'CV',
                from: { emailAddress: { address: 'applicant@example.com' } },
                receivedDateTime: '2026-12-01T00:00:00Z',
                hasAttachments: true,
              },
            ],
          }),
        } as any;
      }
      if (u.endsWith('/attachments?$select=id,name,contentType,size,isInline')) {
        return {
          ok: true,
          json: async () => ({
            value: [{ id: 'att-2', name: 'cv.pdf', contentType: 'application/pdf', size: 1024, isInline: false }],
          }),
        } as any;
      }
      return {
        ok: true,
        json: async () => ({ contentBytes: Buffer.from('%PDF-1.4').toString('base64') }),
      } as any;
    }) as any;

    await syncOutlookInbox({ folderId: 'CVInbox', batchSize: 5 });

    expect(requestedUrls[0]).toMatch(
      /^https:\/\/graph\.microsoft\.com\/v1\.0\/users\/recruitment%40company\.com\/mailFolders\/CVInbox\/messages/
    );
    expect(requestedUrls[1]).toMatch(
      /^https:\/\/graph\.microsoft\.com\/v1\.0\/users\/recruitment%40company\.com\/messages\/msg-2\/attachments\?/
    );
    expect(requestedUrls[2]).toBe(
      'https://graph.microsoft.com/v1.0/users/recruitment%40company.com/messages/msg-2/attachments/att-2'
    );
  });

  it('getCleanEmailBody uses /users/{mailbox} when MICROSOFT_MAILBOX_USER is set', async () => {
    (config as any).MICROSOFT_MAILBOX_USER = 'recruitment@company.com';
    (prisma.emailMessage.findFirst as any).mockResolvedValue({
      id: 'email-1',
      messageId: 'AQMk-graph-msg-99',
      history: [],
    });
    (prisma.emailMessage.update as any).mockResolvedValue({});

    let calledUrl = '';
    global.fetch = vi.fn(async (url: any) => {
      calledUrl = String(url);
      return {
        ok: true,
        json: async () => ({ bodyPreview: 'Hello CV' }),
      } as any;
    }) as any;

    await getCleanEmailBody('email-1');
    expect(calledUrl).toBe(
      'https://graph.microsoft.com/v1.0/users/recruitment%40company.com/messages/AQMk-graph-msg-99?$select=id,subject,bodyPreview,body'
    );
  });
});
