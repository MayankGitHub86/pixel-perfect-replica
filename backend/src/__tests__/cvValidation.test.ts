import { describe, it, expect, beforeEach, vi } from 'vitest';
import { processEmailJob } from '../lib/queue';
import { prisma } from '../lib/db';

describe('CV-Only Candidate Ingestion Validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should reject email without attachment', async () => {
    const emailId = 'test-email-no-attachment';
    
    // Mock email without attachments
    vi.spyOn(prisma.emailMessage, 'findUnique').mockResolvedValueOnce({
      id: emailId,
      mailboxId: 'test-mailbox',
      messageId: 'msg-001',
      subject: 'Job Application',
      fromEmail: 'candidate@example.com',
      receivedAt: new Date(),
      processedAt: null,
      status: 'new',
      error: null,
      candidateId: null,
      applicationId: null,
      history: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      attachments: [], // No attachments
      processingJob: null,
    } as any);

    vi.spyOn(prisma.emailMessage, 'update').mockResolvedValue({} as any);

    await processEmailJob({ emailId });

    // Verify email was rejected
    expect(prisma.emailMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: emailId },
        data: expect.objectContaining({
          status: 'rejected',
          error: 'No valid resume attachment found',
        }),
      })
    );
  });

  it('should reject OneDrive notification email', async () => {
    const emailId = 'test-onedrive-notification';
    
    vi.spyOn(prisma.emailMessage, 'findUnique').mockResolvedValueOnce({
      id: emailId,
      mailboxId: 'test-mailbox',
      messageId: 'msg-002',
      subject: 'Your memories from this day',
      fromEmail: 'photos@onedrive.com',
      receivedAt: new Date(),
      processedAt: null,
      status: 'new',
      error: null,
      candidateId: null,
      applicationId: null,
      history: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      attachments: [],
      processingJob: null,
    } as any);

    vi.spyOn(prisma.emailMessage, 'update').mockResolvedValue({} as any);

    await processEmailJob({ emailId });

    // Verify email was rejected as system notification
    expect(prisma.emailMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: emailId },
        data: expect.objectContaining({
          status: 'rejected',
          error: 'System notification or non-recruitment email',
        }),
      })
    );
  });

  it('should reject email with invalid attachment type', async () => {
    const emailId = 'test-invalid-attachment';
    
    vi.spyOn(prisma.emailMessage, 'findUnique').mockResolvedValueOnce({
      id: emailId,
      mailboxId: 'test-mailbox',
      messageId: 'msg-003',
      subject: 'Job Application',
      fromEmail: 'candidate@example.com',
      receivedAt: new Date(),
      processedAt: null,
      status: 'new',
      error: null,
      candidateId: null,
      applicationId: null,
      history: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      attachments: [
        {
          id: 'att-001',
          emailId,
          filename: 'photo.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 50000,
          storageKey: 'rejected', // Marked as rejected
          status: 'rejected',
          candidateId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      ],
      processingJob: null,
    } as any);

    vi.spyOn(prisma.emailMessage, 'update').mockResolvedValue({} as any);

    await processEmailJob({ emailId });

    // Verify email was rejected due to no valid attachment
    expect(prisma.emailMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: emailId },
        data: expect.objectContaining({
          status: 'rejected',
        }),
      })
    );
  });

  it('should reject email with empty resume text', async () => {
    const emailId = 'test-empty-resume';
    
    vi.spyOn(prisma.emailMessage, 'findUnique').mockResolvedValueOnce({
      id: emailId,
      mailboxId: 'test-mailbox',
      messageId: 'msg-004',
      subject: 'Job Application',
      fromEmail: 'candidate@example.com',
      receivedAt: new Date(),
      processedAt: null,
      status: 'new',
      error: null,
      candidateId: null,
      applicationId: null,
      history: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      attachments: [
        {
          id: 'att-002',
          emailId,
          filename: 'empty.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1000,
          storageKey: 'test-storage-key',
          status: 'done',
          candidateId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      ],
      processingJob: null,
    } as any);

    // Mock file reading to return empty text
    const attachmentService = await import('../lib/attachmentService');
    vi.spyOn(attachmentService, 'readAttachmentFile').mockResolvedValueOnce(Buffer.from(''));

    const resumeParser = await import('../lib/resumeParser');
    vi.spyOn(resumeParser, 'parseResumeBuffer').mockResolvedValueOnce({
      text: '', // Empty text
      isScanned: false,
      wordCount: 0,
      format: 'pdf',
    });

    vi.spyOn(prisma.emailMessage, 'update').mockResolvedValue({} as any);

    await processEmailJob({ emailId });

    // Verify email was rejected due to empty resume text
    expect(prisma.emailMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: emailId },
        data: expect.objectContaining({
          status: 'rejected',
          error: 'Resume text extraction failed or empty',
        }),
      })
    );
  });

  it('should reject email with resume missing candidate identity', async () => {
    const emailId = 'test-missing-identity';
    
    vi.spyOn(prisma.emailMessage, 'findUnique').mockResolvedValueOnce({
      id: emailId,
      mailboxId: 'test-mailbox',
      messageId: 'msg-005',
      subject: 'Job Application',
      fromEmail: 'candidate@example.com',
      receivedAt: new Date(),
      processedAt: null,
      status: 'new',
      error: null,
      candidateId: null,
      applicationId: null,
      history: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      attachments: [
        {
          id: 'att-003',
          emailId,
          filename: 'resume.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 5000,
          storageKey: 'test-storage-key-3',
          status: 'done',
          candidateId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      ],
      processingJob: null,
    } as any);

    // Mock resume with text but no identity
    const attachmentService = await import('../lib/attachmentService');
    vi.spyOn(attachmentService, 'readAttachmentFile').mockResolvedValueOnce(Buffer.from('Some random text without any identity information repeated many times to reach minimum length requirement'));

    const resumeParser = await import('../lib/resumeParser');
    vi.spyOn(resumeParser, 'parseResumeBuffer').mockResolvedValueOnce({
      text: 'Some random text without any identity information repeated many times to reach minimum length requirement',
      isScanned: false,
      wordCount: 15,
      format: 'pdf',
    });

    vi.spyOn(prisma.emailMessage, 'update').mockResolvedValue({} as any);

    await processEmailJob({ emailId });

    // Verify email was marked as needs_review due to missing identity
    expect(prisma.emailMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: emailId },
        data: expect.objectContaining({
          status: 'needs_review',
          error: 'Insufficient candidate identity information in resume',
        }),
      })
    );
  });

  it('should never use sender email as candidate email', async () => {
    // This test verifies the candidateExtractor does not fall back to sender email
    const { extractCandidateInfo } = await import('../lib/candidateExtractor');
    
    const resumeText = 'John Doe\nSoftware Engineer\nPhone: +1234567890\nSkills: JavaScript, React';
    const metadata = {
      subject: 'Job Application',
      from: 'recruiter@company.com', // Sender email should NOT be used
    };

    const extracted = extractCandidateInfo(resumeText, metadata);

    // Verify candidate email is null (not extracted from resume)
    expect(extracted.email).toBeNull();
    // Verify sender email was not used
    expect(extracted.email).not.toBe('recruiter@company.com');
  });

  it('should accept valid CV with complete identity', async () => {
    const emailId = 'test-valid-cv';
    
    vi.spyOn(prisma.emailMessage, 'findUnique').mockResolvedValueOnce({
      id: emailId,
      mailboxId: 'test-mailbox',
      messageId: 'msg-006',
      subject: 'Job Application',
      fromEmail: 'john@example.com',
      receivedAt: new Date(),
      processedAt: null,
      status: 'new',
      error: null,
      candidateId: null,
      applicationId: null,
      history: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      attachments: [
        {
          id: 'att-004',
          emailId,
          filename: 'john_doe_resume.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 50000,
          storageKey: 'valid-resume-key',
          status: 'done',
          candidateId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      ],
      processingJob: null,
    } as any);

    const validResumeText = `
      John Doe
      Email: john.doe@example.com
      Phone: +1234567890
      Location: New York, NY
      
      EXPERIENCE
      Software Engineer at TechCorp
      - Developed applications using React and Node.js
      - 3 years of experience
      
      EDUCATION
      B.Tech Computer Science
      Stanford University, 2020
      
      SKILLS
      JavaScript, TypeScript, React, Node.js, Python
    `;

    const attachmentService = await import('../lib/attachmentService');
    vi.spyOn(attachmentService, 'readAttachmentFile').mockResolvedValueOnce(Buffer.from(validResumeText));

    const resumeParser = await import('../lib/resumeParser');
    vi.spyOn(resumeParser, 'parseResumeBuffer').mockResolvedValueOnce({
      text: validResumeText,
      isScanned: false,
      wordCount: 50,
      format: 'pdf',
    });

    const candidateService = await import('../lib/candidateService');
    vi.spyOn(candidateService, 'ingestCandidate').mockResolvedValueOnce({
      candidateId: 'new-candidate-id',
      applicationId: 'new-application-id',
      isDuplicate: false,
      processingStatus: 'processed',
    });

    vi.spyOn(prisma.emailMessage, 'update').mockResolvedValue({} as any);
    
    const queue = await import('../lib/queue');
    vi.spyOn(queue.excelSyncQueue, 'add').mockResolvedValue({} as any);

    await processEmailJob({ emailId });

    // Verify candidate was created
    expect(candidateService.ingestCandidate).toHaveBeenCalled();
    // Verify Excel sync was queued
    expect(queue.excelSyncQueue.add).toHaveBeenCalledWith('sync', 
      expect.objectContaining({ candidateId: 'new-candidate-id' })
    );
  });
});

describe('Duplicate CV Detection', () => {
  it('should detect duplicate by email', async () => {
    const { ingestCandidate } = await import('../lib/candidateService');
    
    // Mock existing candidate via CandidateContact lookup (new schema)
    vi.spyOn(prisma.candidateContact, 'findFirst').mockResolvedValue({
      id: 'contact-id',
      candidateId: 'existing-id',
      type: 'email',
      value: 'john@example.com',
      isPrimary: true,
      isVerified: true,
      source: 'resume',
      createdAt: new Date(),
      updatedAt: new Date(),
      candidate: {
        id: 'existing-id',
        name: 'John Doe',
        email: 'john@example.com',
        phone: null,
        location: null,
        skills: ['JavaScript'],
        degree: null,
        college: null,
        graduationYear: null,
        experienceYears: null,
        experience: null,
        appliedRole: null,
        receivedAt: new Date(),
        processingStatus: 'processed',
        interviewStatus: 'not_scheduled',
        updatedAt: new Date(),
        resumeRef: null,
        resumeFileName: null,
        resumeUrl: null,
        sourceEmailId: null,
        reviewFields: [],
        createdAt: new Date(),
        sourceEmailMessageId: null,
      }
    } as any);

    vi.spyOn(prisma.candidate, 'update').mockResolvedValue({} as any);
    vi.spyOn(prisma.application, 'create').mockResolvedValue({ id: 'app-id' } as any);
    vi.spyOn(prisma.auditLog, 'create').mockResolvedValue({} as any);

    const result = await ingestCandidate({
      extracted: {
        name: 'John Doe',
        email: 'john@example.com', // Same email
        phone: '+1234567890',
        location: null,
        skills: ['React'],
        degree: null,
        college: null,
        graduationYear: null,
        experienceYears: null,
        experience: null,
        projects: [],
        certifications: [],
        appliedRole: null,
        confidence: 0.8,
        reviewFields: [],
        processingStatus: 'processed',
      },
      sourceEmailId: 'email-123',
    });

    expect(result.isDuplicate).toBe(true);
    expect(result.candidateId).toBe('existing-id');
  });
});
