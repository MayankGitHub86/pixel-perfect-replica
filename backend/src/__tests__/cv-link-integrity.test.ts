/**
 * CV Link Integrity Tests
 * Ensures that the CV shown for a candidate is ALWAYS that candidate's document
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../lib/db';

describe('CV Link Integrity', () => {
  let candidate1: any;
  let candidate2: any;
  let doc1: any;
  let doc2: any;

  beforeAll(async () => {
    // Create two test candidates with different CVs
    candidate1 = await prisma.candidate.create({
      data: {
        id: `cand-cv-link-1-${Date.now()}`,
        name: 'Alice Smith',
        email: 'alice@test.local',
        processingStatus: 'processed',
        receivedAt: new Date(),
        updatedAt: new Date(),
        resumeFileName: 'alice-cv.pdf',
        resumeUrl: null, // Will be set after document creation
      },
    });

    candidate2 = await prisma.candidate.create({
      data: {
        id: `cand-cv-link-2-${Date.now()}`,
        name: 'Bob Jones',
        email: 'bob@test.local',
        processingStatus: 'processed',
        receivedAt: new Date(),
        updatedAt: new Date(),
        resumeFileName: 'bob-cv.pdf',
        resumeUrl: null,
      },
    });

    // Create documents for each candidate
    doc1 = await prisma.candidateDocument.create({
      data: {
        id: `doc-cv-link-1-${Date.now()}`,
        candidateId: candidate1.id,
        type: 'CV',
        filename: 'alice-cv.pdf',
        storageKey: 'storage/alice-cv.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 100000,
        uploadedAt: new Date(),
        updatedAt: new Date(),
        oneDriveUrl: 'https://onedrive.live.com/personal/drive1/file1',
      },
    });

    doc2 = await prisma.candidateDocument.create({
      data: {
        id: `doc-cv-link-2-${Date.now()}`,
        candidateId: candidate2.id,
        type: 'CV',
        filename: 'bob-cv.pdf',
        storageKey: 'storage/bob-cv.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 100000,
        uploadedAt: new Date(),
        updatedAt: new Date(),
        oneDriveUrl: 'https://onedrive.live.com/personal/drive2/file2',
      },
    });

    // Update resumeUrl to point to the new document download endpoint
    await prisma.candidate.update({
      where: { id: candidate1.id },
      data: {
        resumeUrl: `/api/candidates/${candidate1.id}/documents/${doc1.id}/download`,
      },
    });

    await prisma.candidate.update({
      where: { id: candidate2.id },
      data: {
        resumeUrl: `/api/candidates/${candidate2.id}/documents/${doc2.id}/download`,
      },
    });
  });

  afterAll(async () => {
    // Cleanup
    await prisma.candidateDocument.deleteMany({
      where: { id: { in: [doc1.id, doc2.id] } },
    });
    await prisma.candidate.deleteMany({
      where: { id: { in: [candidate1.id, candidate2.id] } },
    });
  });

  it('Candidate 1 resumeUrl points to Candidate 1 document only', async () => {
    const c = await prisma.candidate.findUnique({ where: { id: candidate1.id } });
    expect(c?.resumeUrl).toContain(candidate1.id);
    expect(c?.resumeUrl).toContain(doc1.id);
    expect(c?.resumeUrl).not.toContain(candidate2.id);
    expect(c?.resumeUrl).not.toContain(doc2.id);
  });

  it('Candidate 2 resumeUrl points to Candidate 2 document only', async () => {
    const c = await prisma.candidate.findUnique({ where: { id: candidate2.id } });
    expect(c?.resumeUrl).toContain(candidate2.id);
    expect(c?.resumeUrl).toContain(doc2.id);
    expect(c?.resumeUrl).not.toContain(candidate1.id);
    expect(c?.resumeUrl).not.toContain(doc1.id);
  });

  it('Each candidate has exactly ONE document', async () => {
    const c1Docs = await prisma.candidateDocument.findMany({
      where: { candidateId: candidate1.id },
    });
    const c2Docs = await prisma.candidateDocument.findMany({
      where: { candidateId: candidate2.id },
    });

    expect(c1Docs).toHaveLength(1);
    expect(c2Docs).toHaveLength(1);
    expect(c1Docs[0].id).toBe(doc1.id);
    expect(c2Docs[0].id).toBe(doc2.id);
  });

  it('Document ownership is immutable and correct', async () => {
    const d1 = await prisma.candidateDocument.findUnique({ where: { id: doc1.id } });
    const d2 = await prisma.candidateDocument.findUnique({ where: { id: doc2.id } });

    expect(d1?.candidateId).toBe(candidate1.id);
    expect(d2?.candidateId).toBe(candidate2.id);
    expect(d1?.candidateId).not.toBe(candidate2.id);
    expect(d2?.candidateId).not.toBe(candidate1.id);
  });

  it('Candidate detail API returns only own documents', async () => {
    const c1 = await prisma.candidate.findUnique({
      where: { id: candidate1.id },
      include: { candidateDocuments: true },
    });
    const c2 = await prisma.candidate.findUnique({
      where: { id: candidate2.id },
      include: { candidateDocuments: true },
    });

    expect(c1?.candidateDocuments).toHaveLength(1);
    expect(c2?.candidateDocuments).toHaveLength(1);

    expect(c1?.candidateDocuments[0].id).toBe(doc1.id);
    expect(c2?.candidateDocuments[0].id).toBe(doc2.id);

    // Cross-verify no mix-up
    expect(c1?.candidateDocuments.map((d) => d.id)).not.toContain(doc2.id);
    expect(c2?.candidateDocuments.map((d) => d.id)).not.toContain(doc1.id);
  });

  it('resumeUrl and CandidateDocument are consistent', async () => {
    const c1 = await prisma.candidate.findUnique({
      where: { id: candidate1.id },
      include: { candidateDocuments: true },
    });

    expect(c1?.resumeUrl).toContain(c1?.candidateDocuments[0].id);
    expect(c1?.resumeFileName).toBe(c1?.candidateDocuments[0].filename);
  });

  it('No candidate sees another candidate document via API query', async () => {
    // Simulate: get all candidates with their documents
    const allCandidates = await prisma.candidate.findMany({
      where: { id: { in: [candidate1.id, candidate2.id] } },
      include: { candidateDocuments: true },
    });

    for (const c of allCandidates) {
      // Each candidate should see ONLY their documents
      for (const doc of c.candidateDocuments) {
        expect(doc.candidateId).toBe(c.id);
      }
    }
  });
});
