// backend/src/lib/queue.ts
// BullMQ processing queue and worker for resume ingestion and candidate extraction.

import { Queue, Worker, Job } from 'bullmq';
import { redis } from './redis';
import { prisma } from './db';
import { logger } from '../logger';
import { parseResumeBuffer } from './resumeParser';
import { verifyCvContent } from './cvVerifier';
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

    const validAttachments = email.attachments.filter(
      (a) => (a.status === 'new' || a.status === 'done') && a.storageKey && a.storageKey !== 'rejected' && a.storageKey !== 'pending_download'
    );
    let validAttachment = validAttachments[0];
    let lastRejectedVerification: ReturnType<typeof verifyCvContent> | null = null;

    for (const att of validAttachments) {
      try {
        const fileBuffer = await readAttachmentFile(att.storageKey);
        const parsed = await parseResumeBuffer(fileBuffer, att.filename);
        const attText = parsed.text || '';

        if (parsed.pages && parsed.pages.length > 0) {
          logger.info({
            attachmentId: att.id,
            totalPages: parsed.totalPages,
            ocrApplied: parsed.ocrApplied,
            pageTypes: parsed.pages.map(p => p.pageType),
          }, 'Multi-page document parsed successfully');
        }

        const check = verifyCvContent(attText, parsed?.pages, parsed?.error);
        if (!check.isCv && check.signals.negativeMatches.length > 0 && validAttachments.length > 1) {
          // Skip non-CV attachment (e.g. invoice) and continue checking remaining attachments
          lastRejectedVerification = check;
          logger.info({ emailId, attachmentId: att.id, filename: att.filename, reason: check.reason }, 'Skipping non-CV attachment in multi-attachment email');
          continue;
        }

        validAttachment = att;
        resumeText = attText;
        parsedResult = parsed;
        usedAttachmentId = att.id;
        usedAttachmentFilename = att.filename;
        usedStorageKey = att.storageKey;
        break;
      } catch (attErr: any) {
        logger.warn({ attachmentId: att.id, error: attErr.message }, 'Failed to read attachment buffer');
      }
    }

    if (!usedAttachmentId && lastRejectedVerification) {
      // All attachments were non-CVs; preserve the rejection reason
      resumeText = resumeText || ' ';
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
        : (parsedResult?.error || 'Resume text extraction failed or empty');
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

    // CV VERIFICATION: Reject explicit non-CVs (invoices, menus, certificates, offer letters) immediately
    const verification = verifyCvContent(resumeText, parsedResult?.pages, parsedResult?.error);
    if (!verification.isCv && verification.signals.negativeMatches.length > 0) {
      const targetStatus = verification.status === 'manual_review_required' ? 'needs_review' : 'rejected';
      const history = Array.isArray(email.history) ? [...(email.history as any[])] : [];
      history.push({
        at: new Date().toISOString(),
        step: 'cv_verification',
        status: verification.status,
        confidence: verification.confidence,
        message: verification.reason,
      });
      await prisma.emailMessage.update({
        where: { id: emailId },
        data: { status: targetStatus, error: verification.reason, history },
      });
      if (email.processingJob) {
        await prisma.processingJob.update({ where: { id: email.processingJob.id }, data: { status: 'succeeded', completedAt: new Date() } });
      }
      logger.info({ emailId, status: verification.status, confidence: verification.confidence, reason: verification.reason }, 'Attachment blocked by strict CV-only verification gate');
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

    // Strict CV-only gate: if document lacked CV structure even when identity was present, send to needs_review without creating a candidate
    if (!verification.isCv) {
      const history = Array.isArray(email.history) ? [...(email.history as any[])] : [];
      history.push({ at: new Date().toISOString(), step: 'cv_verification', status: verification.status, confidence: verification.confidence, message: verification.reason });
      await prisma.emailMessage.update({
        where: { id: emailId },
        data: { status: 'needs_review', error: verification.reason, history },
      });
      if (email.processingJob) {
        await prisma.processingJob.update({ where: { id: email.processingJob.id }, data: { status: 'succeeded', completedAt: new Date() } });
      }
      logger.info({ emailId, status: verification.status, reason: verification.reason }, 'Ambiguous document routed to manual review without candidate creation');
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

    // UPLOAD TO ONEDRIVE & CREATE CANDIDATEDOCUMENT RECORD AFTER INGESTION
    let createdDocumentId: string | undefined;
    if (usedAttachmentFilename && usedStorageKey) {
      try {
        const { uploadResumeToOneDrive } = await import('./attachmentService');
        const fileBuffer = await readAttachmentFile(usedStorageKey);
        const mimeType = email.attachments.find(a => a.id === usedAttachmentId)?.mimeType || 'application/octet-stream';
        const odResult = await uploadResumeToOneDrive(
          ingestResult.candidateId,
          usedAttachmentFilename,
          fileBuffer,
          mimeType
        );
        resumeUrl = odResult.webUrl;

        const [driveId, itemId] = odResult.driveItemId.split('!');
        if (driveId && itemId) {
          const doc = await prisma.candidateDocument.upsert({
            where: {
              candidateId_driveId_itemId: {
                candidateId: ingestResult.candidateId,
                driveId,
                itemId: odResult.driveItemId,
              },
            },
            create: {
              id: randomUUID(),
              candidateId: ingestResult.candidateId,
              type: path.extname(usedAttachmentFilename).substring(1).toLowerCase() || 'unknown',
              filename: usedAttachmentFilename,
              mimeType,
              sizeBytes: fileBuffer.length,
              storageKey: usedStorageKey,
              oneDriveUrl: odResult.webUrl,
              driveId,
              itemId: odResult.driveItemId,
              graphWebUrl: odResult.webUrl,
              uploadedAt: new Date(),
              updatedAt: new Date(),
              isPrimary: true,
              isLatest: true,
              sourceEmailId: email.id,
              sourceAttachmentId: usedAttachmentId ?? null,
            },
            update: {
              isLatest: true,
              isPrimary: true,
              oneDriveUrl: odResult.webUrl,
              graphWebUrl: odResult.webUrl,
              uploadedAt: new Date(),
              updatedAt: new Date(),
            },
          });
          createdDocumentId = doc.id;
        }

        await prisma.candidate.update({
          where: { id: ingestResult.candidateId },
          data: { resumeUrl: odResult.webUrl, updatedAt: new Date() },
        });

        logger.info({
          candidateId: ingestResult.candidateId,
          documentId: createdDocumentId,
          driveItemId: odResult.driveItemId,
          filename: usedAttachmentFilename,
        }, 'CandidateDocument created with Graph metadata');
      } catch (docErr: any) {
        logger.error({
          candidateId: ingestResult.candidateId,
          error: docErr.message,
        }, 'Failed to upload resume or create CandidateDocument record');
      }
    }

    // Enqueue Excel sync for this candidate automatically
    const activeWb = await prisma.excelWorkbook.findFirst({ select: { id: true } });
    await excelSyncQueue.add('sync', {
      candidateId: ingestResult.candidateId,
      ...(createdDocumentId ? { documentId: createdDocumentId } : {}),
      ...(activeWb ? { workbookId: activeWb.id } : {}),
    });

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
export interface ExcelSyncJobData {
  candidateId: string;
  documentId?: string;
  workbookId?: string;
}

export const EXCEL_SYNC_QUEUE_NAME = 'excel-sync';
export const excelSyncQueue = new Queue<ExcelSyncJobData>(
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

export const excelSyncWorker = new Worker<ExcelSyncJobData, boolean>(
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
    concurrency: 1,
    limiter: {
      max: 10, // Maximum 10 jobs per duration
      duration: 10000, // 10 seconds (prevents hammering Graph API)
    },
  }
);
excelSyncWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, candidateId: job?.data?.candidateId, error: err.message }, 'Excel sync job failed'));
