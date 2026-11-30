// backend/src/lib/queue.ts
// BullMQ processing queue and worker for resume ingestion and candidate extraction.

import { Queue, Worker, Job } from 'bullmq';
import { redis } from './redis';
import { prisma } from './db';
import { logger } from '../logger';
import { parseResumeBuffer } from './resumeParser';
import { extractCandidateInfo } from './candidateExtractor';
import { ingestCandidate } from './candidateService';
import { readAttachmentFile } from './attachmentService';
import { randomUUID } from 'crypto';
import path from 'path';
// import { excelSyncQueue } from './queue'; // placeholder removed – defined later in this file

export interface EmailProcessingJobData {
  emailId: string;
  requestId?: string;
}

export const EMAIL_PROCESSING_QUEUE_NAME = 'email-processing';

export const emailProcessingQueue = new Queue<EmailProcessingJobData>(
  EMAIL_PROCESSING_QUEUE_NAME,
  {
    connection: redis as any,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: true,
      removeOnFail: false,
    },
  }
);

export async function processEmailJob(jobData: EmailProcessingJobData): Promise<void> {
  const { emailId, requestId = 'system' } = jobData;

  const email = await prisma.emailMessage.findUnique({
    where: { id: emailId },
    include: { attachments: true, processingJob: true },
  });
  if (!email) throw new Error(`Email ${emailId} not found.`);

  await prisma.emailMessage.update({ where: { id: emailId }, data: { status: 'processing' } });
  if (email.processingJob) {
    await prisma.processingJob.update({ where: { id: email.processingJob.id }, data: { status: 'processing', startedAt: new Date() } });
  }

  try {
    let resumeText = '';
    let usedAttachmentId: string | undefined;
    let usedAttachmentFilename: string | undefined;
    let usedStorageKey: string | undefined;
    let resumeUrl: string | undefined;
    let parsedResult: any = null; // Store parsed document for later use

    const validAttachment = email.attachments.find(
      (a) => (a.status === 'new' || a.status === 'done') && a.storageKey && a.storageKey !== 'rejected' && a.storageKey !== 'pending_download'
    );
    if (validAttachment) {
      try {
        const fileBuffer = await readAttachmentFile(validAttachment.storageKey);
        const parsed = await parseResumeBuffer(fileBuffer, validAttachment.filename);
        resumeText = parsed.text;
        parsedResult = parsed; // Store for extractCandidateInfo later
        usedAttachmentId = validAttachment.id;
        usedAttachmentFilename = validAttachment.filename;
        usedStorageKey = validAttachment.storageKey;

        // Log parsing results for multi-page PDFs and OCR application
        if (parsed.pages && parsed.pages.length > 0) {
          logger.info({
            attachmentId: validAttachment.id,
            totalPages: parsed.totalPages,
            ocrApplied: parsed.ocrApplied,
            pageTypes: parsed.pages.map(p => p.pageType),
          }, 'Multi-page document parsed successfully');
        }

        try {
          const { uploadResumeToOneDrive } = await import('./attachmentService');
          const odResult = await uploadResumeToOneDrive(
            email.candidateId || email.id,
            validAttachment.filename,
            fileBuffer,
            validAttachment.mimeType
          );
          resumeUrl = odResult.webUrl;
        } catch (odErr: any) {
          logger.warn({ attachmentId: validAttachment.id, error: odErr.message }, 'Failed to upload attachment to OneDrive');
        }
      } catch (attErr: any) {
        logger.warn({ attachmentId: validAttachment.id, error: attErr.message }, 'Failed to read attachment buffer');
      }
    }

    // VALIDATION: Check if this is a genuine resume with valid attachment and extracted content
    const fromLower = email.fromEmail.toLowerCase();
    const subjectLower = (email.subject || '').toLowerCase();
    
    // Reject system notifications and non-recruitment emails
    if (
      // OneDrive/Microsoft system notifications
      fromLower.includes('photos@onedrive.com') ||
      fromLower.includes('noreply@') ||
      fromLower.includes('no-reply@') ||
      fromLower.includes('notifications@') ||
      // Common notification patterns
      subjectLower.includes('your memories') ||
      subjectLower.includes('newsletter') ||
      subjectLower.includes('unsubscribe')
    ) {
      const reason = 'System notification or non-recruitment email';
      const history = Array.isArray(email.history) ? [...(email.history as any[])] : [];
      history.push({ at: new Date().toISOString(), step: 'validation', status: 'rejected', message: reason });
      await prisma.emailMessage.update({
        where: { id: emailId },
        data: { status: 'rejected', error: reason, history },
      });
      if (email.processingJob) {
        await prisma.processingJob.update({ where: { id: email.processingJob.id }, data: { status: 'succeeded', completedAt: new Date() } });
      }
      logger.info({ emailId, fromEmail: email.fromEmail, reason }, 'Email rejected - not a recruitment message');
      return;
    }

    // Reject if no valid resume attachment or empty resume text
    if (!validAttachment || !resumeText || resumeText.trim().length < 50) {
      const reason = !validAttachment 
        ? 'No valid resume attachment found'
        : 'Resume text extraction failed or empty';
      const history = Array.isArray(email.history) ? [...(email.history as any[])] : [];
      history.push({ at: new Date().toISOString(), step: 'validation', status: 'rejected', message: reason });
      await prisma.emailMessage.update({
        where: { id: emailId },
        data: { status: 'rejected', error: reason, history },
      });
      if (email.processingJob) {
        await prisma.processingJob.update({ where: { id: email.processingJob.id }, data: { status: 'succeeded', completedAt: new Date() } });
      }
      logger.info({ emailId, reason }, 'Email rejected - no valid resume');
      return;
    }

    const extracted = extractCandidateInfo(resumeText, { subject: email.subject, from: email.fromEmail }, parsedResult?.pages);

    // VALIDATION: Verify minimum candidate identity information exists in resume
    if (!extracted.name || (!extracted.email && !extracted.phone)) {
      const reason = 'Insufficient candidate identity information in resume';
      const history = Array.isArray(email.history) ? [...(email.history as any[])] : [];
      history.push({ at: new Date().toISOString(), step: 'validation', status: 'rejected', message: `${reason}. Missing: ${!extracted.name ? 'name' : ''} ${!extracted.email && !extracted.phone ? 'email/phone' : ''}` });
      await prisma.emailMessage.update({
        where: { id: emailId },
        data: { status: 'needs_review', error: reason, history },
      });
      if (email.processingJob) {
        await prisma.processingJob.update({ where: { id: email.processingJob.id }, data: { status: 'succeeded', completedAt: new Date() } });
      }
      logger.info({ emailId, extracted: { name: extracted.name, email: extracted.email, phone: extracted.phone }, reason }, 'Email needs manual review - insufficient identity data');
      return;
    }

    // Proceed with candidate ingestion for valid resumes
    const ingestResult = await ingestCandidate({
      extracted,
      sourceEmailId: email.id,
      sourceEmailAddress: email.fromEmail,
      attachmentId: usedAttachmentId,
      attachmentFilename: usedAttachmentFilename,
      storageKey: usedStorageKey,
      resumeUrl,
      requestId,
    });

    // CREATE CANDIDATEDOCUMENT RECORD IMMEDIATELY AFTER INGESTION
    if (resumeUrl && usedAttachmentFilename) {
      try {
        const { uploadResumeToOneDrive } = await import('./attachmentService');
        // Parse driveId and itemId from the Graph response
        // Format: "DRIVE_ID!ITEM_ID" 
        const fileBuffer = await readAttachmentFile(usedStorageKey!);
        const odResult = await uploadResumeToOneDrive(
          ingestResult.candidateId,
          usedAttachmentFilename,
          fileBuffer,
          email.attachments.find(a => a.id === usedAttachmentId)?.mimeType || 'application/octet-stream'
        );
        
        // Extract driveId and itemId from driveItemId
        const [driveId, itemId] = odResult.driveItemId.split('!');
        
        // Upsert CandidateDocument with idempotency on (candidateId, driveId, itemId)
        await prisma.candidateDocument.upsert({
          where: {
            candidateId_driveId_itemId: {
              candidateId: ingestResult.candidateId,
              driveId: driveId || null,
              itemId: itemId || null,
            }
          },
          create: {
            id: randomUUID(),
            candidateId: ingestResult.candidateId,
            type: path.extname(usedAttachmentFilename).substring(1).toLowerCase() || 'unknown',
            filename: usedAttachmentFilename,
            mimeType: email.attachments.find(a => a.id === usedAttachmentId)?.mimeType || 'application/octet-stream',
            sizeBytes: fileBuffer.length,
            storageKey: usedStorageKey!,
            oneDriveUrl: odResult.webUrl,
            driveId: driveId || null,
            itemId: itemId || null,
            graphWebUrl: odResult.webUrl,
            uploadedAt: new Date(),
            updatedAt: new Date(),
            isPrimary: true,  // First document is primary
            isLatest: true,
            sourceEmailId: email.id,
            sourceAttachmentId: usedAttachmentId,
          },
          update: {
            isLatest: true,
            isPrimary: true,
            graphWebUrl: odResult.webUrl,
            uploadedAt: new Date(),
            updatedAt: new Date(),
          },
        });
        
        logger.info({
          candidateId: ingestResult.candidateId,
          documentId: odResult.driveItemId,
          filename: usedAttachmentFilename,
        }, 'CandidateDocument created with Graph metadata');
      } catch (docErr: any) {
        logger.error({
          candidateId: ingestResult.candidateId,
          error: docErr.message,
        }, 'Failed to create CandidateDocument record');
      }
    }

    // Enqueue Excel sync for this candidate automatically
    await excelSyncQueue.add('sync', { candidateId: ingestResult.candidateId });

    const history = Array.isArray(email.history) ? [...(email.history as any[])] : [];
    history.push({ at: new Date().toISOString(), step: 'field_extraction', status: 'succeeded', message: `Candidate extracted (Status: ${ingestResult.processingStatus})` });
    await prisma.emailMessage.update({
      where: { id: emailId },
      data: { status: ingestResult.processingStatus, candidateId: ingestResult.candidateId, applicationId: ingestResult.applicationId, processedAt: new Date(), history },
    });

    if (email.processingJob) {
      await prisma.processingJob.update({ where: { id: email.processingJob.id }, data: { status: 'succeeded', completedAt: new Date() } });
    }
    logger.info({ emailId, candidateId: ingestResult.candidateId }, 'Email processing job completed');
  } catch (err: any) {
    logger.error({ emailId, error: err.message }, 'Email processing job failed');
    await prisma.emailMessage.update({ where: { id: emailId }, data: { status: 'failed', error: err.message } });
    if (email.processingJob) {
      await prisma.processingJob.update({ where: { id: email.processingJob.id }, data: { status: 'failed', lastError: err.message, completedAt: new Date() } });
    }
    throw err;
  }
}

export const emailWorker = new Worker<EmailProcessingJobData>(
  EMAIL_PROCESSING_QUEUE_NAME,
  async (job: Job<EmailProcessingJobData>) => {
    await processEmailJob(job.data);
  },
  { connection: redis as any, concurrency: 3 }
);
emailWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, error: err.message }, 'BullMQ email worker job failed'));

// ---- Excel sync queue and worker ----
export const EXCEL_SYNC_QUEUE_NAME = 'excel-sync';
export const excelSyncQueue = new Queue<{ candidateId: string }>(
  EXCEL_SYNC_QUEUE_NAME,
  {
    connection: redis as any,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { age: 86400, count: 100 }, // Keep for 24h or last 100
      removeOnFail: false, // Keep failed jobs for investigation
    },
  }
);

export const excelSyncWorker = new Worker<{ candidateId: string }, boolean>(
  EXCEL_SYNC_QUEUE_NAME,
  async (job) => {
    const { candidateId } = job.data;
    const { upsertCandidateRow } = await import('./excel');
    const success = await upsertCandidateRow(candidateId);
    
    if (!success) {
      // Throw error to trigger BullMQ retry mechanism
      throw new Error(`Excel sync failed for candidate ${candidateId}: readback verification failed`);
    }
    
    return success;
  },
  {
    connection: redis as any,
    concurrency: 3,
    limiter: {
      max: 10, // Maximum 10 jobs per duration
      duration: 10000, // 10 seconds (prevents hammering Graph API)
    },
  }
);
excelSyncWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, candidateId: job?.data?.candidateId, error: err.message }, 'Excel sync job failed'));
