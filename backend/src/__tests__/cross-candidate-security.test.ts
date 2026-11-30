/**
 * Cross-candidate security tests - Database isolation verification
 * Verifies that documents are properly isolated by candidate ownership
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../lib/db';

describe('Cross-Candidate Security - Database Level', () => {
  let candidate1: any;
  let candidate2: any;
  let doc1: any;
  let doc2: any;

  beforeAll(async () => {
    // Create two test candidates
    candidate1 = await prisma.candidate.create({
      data: {
        id: 'candidate-sec-1',
        name: 'Candidate One',
        email: 'candidate1@test.local',
        processingStatus: 'processed',
        receivedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    candidate2 = await prisma.candidate.create({
      data: {
        id: 'candidate-sec-2',
        name: 'Candidate Two',
        email: 'candidate2@test.local',
        processingStatus: 'processed',
        receivedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    // Create documents for each candidate
    doc1 = await prisma.candidateDocument.create({
      data: {
        id: 'doc-sec-1',
        candidateId: candidate1.id,
        type: 'CV',
        filename: 'candidate1-cv.pdf',
        storageKey: 'storage/candidate1-cv.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 100000,
        uploadedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    doc2 = await prisma.candidateDocument.create({
      data: {
        id: 'doc-sec-2',
        candidateId: candidate2.id,
        type: 'CV',
        filename: 'candidate2-cv.pdf',
        storageKey: 'storage/candidate2-cv.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 100000,
        uploadedAt: new Date(),
        updatedAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    // Cleanup
    await prisma.candidateDocument.deleteMany({
      where: { id: { in: ['doc-sec-1', 'doc-sec-2'] } },
    });
    await prisma.candidate.deleteMany({
      where: { id: { in: ['candidate-sec-1', 'candidate-sec-2'] } },
    });
  });

  it('Document ownership is correctly enforced at database level', async () => {
    // Verify that doc1 is owned by candidate1 only
    const doc = await prisma.candidateDocument.findUnique({
      where: { id: 'doc-sec-1' },
    });

    expect(doc?.candidateId).toBe(candidate1.id);
    expect(doc?.candidateId).not.toBe(candidate2.id);
  });

  it('Each candidate\'s documents are isolated in the database', async () => {
    const c1Docs = await prisma.candidateDocument.findMany({
      where: { candidateId: candidate1.id },
    });

    const c2Docs = await prisma.candidateDocument.findMany({
      where: { candidateId: candidate2.id },
    });

    // Verify isolation
    expect(c1Docs).toHaveLength(1);
    expect(c2Docs).toHaveLength(1);
    expect(c1Docs[0].id).toBe(doc1.id);
    expect(c2Docs[0].id).toBe(doc2.id);

    // Verify no cross-contamination
    const c1Ids = c1Docs.map((d) => d.id);
    const c2Ids = c2Docs.map((d) => d.id);
    expect(c1Ids).not.toContain(doc2.id);
    expect(c2Ids).not.toContain(doc1.id);
  });

  it('Candidate query returns only their own documents', async () => {
    const withDocs = await prisma.candidate.findUnique({
      where: { id: candidate1.id },
      include: { candidateDocuments: true },
    });

    expect(withDocs?.candidateDocuments).toHaveLength(1);
    expect(withDocs?.candidateDocuments[0].id).toBe(doc1.id);
  });
});
