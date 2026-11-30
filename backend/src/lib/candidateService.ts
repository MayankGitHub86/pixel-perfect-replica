// backend/src/lib/candidateService.ts
// Candidate creation, deduplication, and application linking with audit logging.

import { prisma } from './db';
import { logger } from '../logger';
import type { ExtractedCandidate } from './candidateExtractor';
import { randomUUID } from 'crypto';

/**
 * Sanitize a string value to ensure valid UTF-8 for PostgreSQL.
 */
function sanitizeString(value: string | null | undefined): string | null {
  if (!value) return null;
  
  // Remove null bytes and invalid UTF-8 sequences
  let sanitized = value.replace(/\x00/g, '');
  const buffer = Buffer.from(sanitized, 'utf8');
  sanitized = buffer.toString('utf8');
  
  // Remove problematic control characters (keep tab, newline, carriage return)
  sanitized = sanitized.replace(/[\x00-\x08\x0B-\x0C\x0E-\x1F]/g, '').trim();
  
  return sanitized || null;
}

export interface IngestCandidateParams {
  extracted: ExtractedCandidate;
  sourceEmailId?: string;
  sourceEmailAddress?: string;
  attachmentId?: string;
  attachmentFilename?: string;
  storageKey?: string;
  resumeUrl?: string;
  requestId?: string;
}

export interface IngestCandidateResult {
  candidateId: string;
  applicationId: string;
  isDuplicate: boolean;
  processingStatus: string;
}

/**
 * Ingest candidate and application with deduplication on normalized email.
 */
export async function ingestCandidate(params: IngestCandidateParams): Promise<IngestCandidateResult> {
  const {
    extracted,
    sourceEmailId,        // This is the EmailMessage UUID - kept for backward compatibility
    sourceEmailAddress = '',  // This is the actual sender email address
    attachmentId,
    attachmentFilename,
    storageKey,
    resumeUrl,
    requestId = 'system',
  } = params;

  const normalizedEmail = extracted.email ? extracted.email.toLowerCase().trim() : null;

  // 1. Check for existing candidate if email is present
  // NEW: Query via CandidateContact table instead of Candidate.email (which is no longer unique)
  let existingCandidate = null;
  if (normalizedEmail) {
    const existingContact = await prisma.candidateContact.findFirst({
      where: {
        type: 'email',
        value: normalizedEmail,
      },
      include: {
        candidate: true,
      }
    });
    existingCandidate = existingContact?.candidate || null;
  }

  let candidateId: string;
  let isDuplicate = false;

  if (existingCandidate) {
    // Duplicate detected — merge / update existing candidate record
    isDuplicate = true;
    candidateId = existingCandidate.id;

    // Merge skills without duplicating
    const mergedSkills = Array.from(new Set([...existingCandidate.skills, ...extracted.skills]));

    await prisma.candidate.update({
      where: { id: candidateId },
      data: {
        skills: mergedSkills,
        // Update fields if missing on existing record
        ...(existingCandidate.name ? {} : { name: sanitizeString(extracted.name) }),
        ...(existingCandidate.phone ? {} : { phone: sanitizeString(extracted.phone) }),
        ...(existingCandidate.location ? {} : { location: sanitizeString(extracted.location) }),
        ...(existingCandidate.college ? {} : { college: sanitizeString(extracted.college) }),
        ...(existingCandidate.degree ? {} : { degree: sanitizeString(extracted.degree) }),
        ...(existingCandidate.graduationYear != null ? {} : (extracted.graduationYear != null ? { graduationYear: extracted.graduationYear } : {})),
        ...(existingCandidate.experienceYears != null ? {} : (extracted.experienceYears != null ? { experienceYears: extracted.experienceYears } : {})),
        ...((existingCandidate.experience && existingCandidate.experience.length > 0) ? {} : (extracted.experience ? { experience: sanitizeString(extracted.experience) } : {})),
        // Update resume reference if new attachment provided
        ...(storageKey ? { resumeRef: storageKey } : {}),
        ...(attachmentFilename ? { resumeFileName: sanitizeString(attachmentFilename) } : {}),
        ...(resumeUrl ? { resumeUrl } : {}),
        updatedAt: new Date(),
      },
    });

    // Create Audit Log for merge
    await prisma.auditLog.create({
      data: {
        id: randomUUID(),
        actor: 'system',
        action: 'candidate_merged',
        related: candidateId,
        entity: 'Candidate',
        entityId: candidateId,
        result: 'success',
        requestId,
        payload: {
          email: normalizedEmail,
          sourceEmailId,
          sourceEmailAddress,
          reason: 'Duplicate candidate matched on email address',
        },
      },
    });

    logger.info({ candidateId, email: normalizedEmail }, 'Existing candidate deduplicated and updated');
  } else {
    // New candidate — create fresh record
    // FIXED: Store sender email address in sourceEmailId, not the EmailMessage UUID
    const newCandidate = await prisma.candidate.create({
      data: {
        id: randomUUID(),
        name: sanitizeString(extracted.name),
        email: normalizedEmail,
        phone: sanitizeString(extracted.phone),
        location: sanitizeString(extracted.location),
        college: sanitizeString(extracted.college),
        degree: sanitizeString(extracted.degree),
        graduationYear: extracted.graduationYear,
        skills: extracted.skills.map(s => sanitizeString(s) || '').filter(s => s),
        experienceYears: extracted.experienceYears,
        experience: sanitizeString(extracted.experience),
        appliedRole: sanitizeString(extracted.appliedRole) || 'General Application',
        processingStatus: extracted.processingStatus,
        resumeRef: storageKey || null,
        resumeFileName: sanitizeString(attachmentFilename),
        resumeUrl: resumeUrl || null,
        sourceEmailId: sanitizeString(sourceEmailAddress),
        reviewFields: extracted.reviewFields,
        updatedAt: new Date(),
      },
    });

    candidateId = newCandidate.id;

    // Create CandidateContact records for email and phone
    if (normalizedEmail) {
      await prisma.candidateContact.create({
        data: {
          id: randomUUID(),
          candidateId,
          type: 'email',
          value: normalizedEmail,
          isPrimary: true,
          isVerified: true, // Email from CV considered verified
          source: 'resume',
          updatedAt: new Date(),
        },
      }).catch(err => {
        logger.warn({ candidateId, email: normalizedEmail, error: err.message }, 'Failed to create email contact');
      });
    }

    const normalizedPhone = extracted.phone ? sanitizeString(extracted.phone) : null;
    if (normalizedPhone) {
      await prisma.candidateContact.create({
        data: {
          id: randomUUID(),
          candidateId,
          type: 'phone',
          value: normalizedPhone,
          isPrimary: true,
          isVerified: false, // Phone not automatically verified
          source: 'resume',
          updatedAt: new Date(),
        },
      }).catch(err => {
        logger.warn({ candidateId, phone: normalizedPhone, error: err.message }, 'Failed to create phone contact');
      });
    }

    // Create Audit Log for creation
    await prisma.auditLog.create({
      data: {
        id: randomUUID(),
        actor: 'system',
        action: 'candidate_created',
        related: candidateId,
        entity: 'Candidate',
        entityId: candidateId,
        result: 'success',
        requestId,
        payload: {
          email: normalizedEmail,
          appliedRole: extracted.appliedRole,
          confidence: extracted.confidence,
          processingStatus: extracted.processingStatus,
          sourceEmailAddress,
        },
      },
    });

    logger.info({ candidateId, email: normalizedEmail, sourceEmailAddress }, 'New candidate created');
  }

  // ===== CREATE CANDIDATEEDUCATION RECORDS =====
  // Store all extracted education qualifications in structured table
  // ONLY create new records for new candidates (not duplicates)
  if (!isDuplicate && extracted.educationQualifications && extracted.educationQualifications.length > 0) {
    try {
      const educationRecords = extracted.educationQualifications
        .filter(qual => qual.confidence >= 0.6) // Only store high-confidence qualifications
        .map(qual => ({
          id: randomUUID(),
          candidateId,
          degree: sanitizeString(qual.degree) || 'Unknown',
          specialization: sanitizeString(qual.specialization),
          institution: sanitizeString(qual.institution),
          startYear: qual.startYear || null,
          completionYear: qual.completionYear || null,
          expectedYear: qual.expectedYear || null,
          status: qual.status || 'unclear',
          sourceDocumentId: attachmentId || null,
          sourceFileName: sanitizeString(attachmentFilename),
          pageNumber: qual.pageNumber || null,
          sourceText: sanitizeString(qual.sourceText),
          confidence: qual.confidence,
          reviewStatus: qual.confidence >= 0.8 ? 'approved' : 'pending',
          createdAt: new Date(),
          updatedAt: new Date(),
        }));

      if (educationRecords.length > 0) {
        await prisma.candidateEducation.createMany({
          data: educationRecords,
          skipDuplicates: true,
        });

        logger.info(
          { 
            candidateId, 
            educationCount: educationRecords.length,
            degrees: educationRecords.map(r => r.degree),
          }, 
          'CandidateEducation records created'
        );
      }
    } catch (eduErr: any) {
      // Don't fail the entire ingestion if education storage fails
      logger.error({ 
        candidateId, 
        error: eduErr.message,
        stack: eduErr.stack,
      }, 'Failed to create CandidateEducation records');
    }
  }

  // 2. Create Application record linked to Candidate
  const application = await prisma.application.create({
    data: {
      id: randomUUID(),
      candidateId,
      role: extracted.appliedRole || 'General Application',
      sourceEmail: sourceEmailAddress || (normalizedEmail || ''),
      status: 'new',
      updatedAt: new Date(),
    },
  });

  // 3. Link Attachment to Candidate if attachmentId is provided
  if (attachmentId) {
    await prisma.attachment.update({
      where: { id: attachmentId },
      data: {
        candidateId,
        status: 'done',
        processedAt: new Date(),
      },
    }).catch((err) => {
      logger.warn({ attachmentId, err: err.message }, 'Failed to link attachment to candidate');
    });
  }

  return {
    candidateId,
    applicationId: application.id,
    isDuplicate,
    processingStatus: extracted.processingStatus,
  };
}

