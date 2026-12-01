import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockFindUniqueEmail,
  mockUpdateEmail,
  mockUpdateJob,
  mockFindFirstWb,
  mockReadAttachmentFile,
  mockParseResumeBuffer,
  mockIngestCandidate,
  mockExcelAdd,
} = vi.hoisted(() => ({
  mockFindUniqueEmail: vi.fn(),
  mockUpdateEmail: vi.fn(),
  mockUpdateJob: vi.fn(),
  mockFindFirstWb: vi.fn(),
  mockReadAttachmentFile: vi.fn(),
  mockParseResumeBuffer: vi.fn(),
  mockIngestCandidate: vi.fn(),
  mockExcelAdd: vi.fn(),
}));

vi.mock('../lib/db', () => ({
  prisma: {
    emailMessage: {
      findUnique: mockFindUniqueEmail,
      update: mockUpdateEmail,
    },
    processingJob: {
      update: mockUpdateJob,
    },
    excelWorkbook: {
      findFirst: mockFindFirstWb,
    },
    candidateDocument: {
      upsert: vi.fn().mockResolvedValue({ id: 'doc-1' }),
    },
    candidate: {
      update: vi.fn().mockResolvedValue({}),
    },
  },
}));

vi.mock('../lib/redis', () => ({
  redis: { on: vi.fn(), status: 'ready' },
}));

vi.mock('../lib/attachmentService', () => ({
  readAttachmentFile: mockReadAttachmentFile,
  uploadResumeToOneDrive: vi.fn().mockResolvedValue({
    driveItemId: 'drive1!item1',
    webUrl: 'https://onedrive.live.com/test',
  }),
}));

vi.mock('../lib/resumeParser', () => ({
  parseResumeBuffer: mockParseResumeBuffer,
}));

vi.mock('../lib/candidateService', () => ({
  ingestCandidate: mockIngestCandidate,
}));

vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(() => ({ add: mockExcelAdd })),
  Worker: vi.fn().mockImplementation(() => ({ on: vi.fn() })),
}));

import { processEmailJob } from '../lib/queue';

describe('Queue Multi-Attachment & Idempotency Regression', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindFirstWb.mockResolvedValue({ id: 'wb-1' });
    mockIngestCandidate.mockResolvedValue({
      candidateId: 'cand-uuid-1',
      applicationId: 'app-1',
      processingStatus: 'processed',
    });
  });

  it('skips an invoice attachment first and ingests a genuine CV second', async () => {
    mockFindUniqueEmail.mockResolvedValue({
      id: 'email-mixed-1',
      subject: 'Application',
      fromEmail: 'applicant@example.com',
      history: [],
      processingJob: { id: 'job-1' },
      attachments: [
        { id: 'att-inv', filename: 'invoice.pdf', status: 'new', storageKey: 'key-inv', mimeType: 'application/pdf' },
        { id: 'att-cv', filename: 'resume.pdf', status: 'new', storageKey: 'key-cv', mimeType: 'application/pdf' },
      ],
    });

    mockReadAttachmentFile.mockImplementation(async (key: string) => Buffer.from(key));
    mockParseResumeBuffer.mockImplementation(async (_buf: Buffer, filename: string) => {
      if (filename === 'invoice.pdf') {
        return {
          text: 'TAX INVOICE\nInvoice No: INV-100\nBill To: Acme\nSubtotal: $500\nAmount Due: $500\nPayment Terms: Net 30',
          pages: [{ pageNumber: 1, text: 'TAX INVOICE', pageType: 'other' }],
        };
      }
      return {
        text: 'Rohan Mehta\nrohan.mehta@example.com\n+91 9876543210\nWork Experience: Software Engineer at TechCo\nEducation: B.Tech CS\nSkills: TypeScript, React, Node.js',
        pages: [{ pageNumber: 1, text: 'Rohan Mehta', pageType: 'resume' }],
      };
    });

    await processEmailJob({ emailId: 'email-mixed-1', requestId: 'req-1' });

    expect(mockIngestCandidate).toHaveBeenCalledTimes(1);
    expect(mockIngestCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        attachmentId: 'att-cv',
        attachmentFilename: 'resume.pdf',
      })
    );
    expect(mockExcelAdd).toHaveBeenCalledTimes(1);
  });

  it('continues to later valid CV if an earlier attachment fails to read', async () => {
    mockFindUniqueEmail.mockResolvedValue({
      id: 'email-err-1',
      subject: 'Application',
      fromEmail: 'applicant@example.com',
      history: [],
      processingJob: { id: 'job-2' },
      attachments: [
        { id: 'att-bad', filename: 'corrupt.pdf', status: 'new', storageKey: 'key-bad', mimeType: 'application/pdf' },
        { id: 'att-cv', filename: 'resume.pdf', status: 'new', storageKey: 'key-cv', mimeType: 'application/pdf' },
      ],
    });

    mockReadAttachmentFile.mockImplementation(async (key: string) => {
      if (key === 'key-bad') throw new Error('ENOENT: file missing');
      return Buffer.from('cv-bytes');
    });
    mockParseResumeBuffer.mockResolvedValue({
      text: 'Priya Nair\npriya.nair@example.com\n+91 9123456789\nWork Experience: Backend Developer\nEducation: M.Tech\nSkills: Python, PostgreSQL',
      pages: [{ pageNumber: 1, text: 'Priya Nair', pageType: 'resume' }],
    });

    await processEmailJob({ emailId: 'email-err-1', requestId: 'req-2' });

    expect(mockIngestCandidate).toHaveBeenCalledTimes(1);
    expect(mockIngestCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        attachmentId: 'att-cv',
        attachmentFilename: 'resume.pdf',
      })
    );
  });
});
