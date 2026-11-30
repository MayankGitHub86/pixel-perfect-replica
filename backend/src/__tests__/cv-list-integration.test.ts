/**
 * CV List Integration Tests
 * Verifies that candidate list API returns documents for each candidate
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../lib/db';

describe('Candidate List CV Display', () => {
  let candidate1: any;
  let candidate2: any;
  let doc1: any;
  let doc2: any;

  beforeAll(async () => {
    // Create two test candidates with documents
    candidate1 = await prisma.candidate.create({
      data: {
        id: `cand-list-cv-1-${Date.now()}`,
        name: 'Test Candidate One',
        email: 'test1@example.com',
        processingStatus: 'processed',
        receivedAt: new Date(),
        updatedAt: new Date(),
        resumeFileName: 'test1-cv.pdf',
        resumeUrl: null,
      },
    });

    candidate2 = await prisma.candidate.create({
      data: {
        id: `cand-list-cv-2-${Date.now()}`,
        name: 'Test Candidate Two',
        email: 'test2@example.com',
        processingStatus: 'processed',
        receivedAt: new Date(),
        updatedAt: new Date(),
        resumeFileName: 'test2-cv.pdf',
        resumeUrl: null,
      },
    });

    // Create documents for each candidate
    doc1 = await prisma.candidateDocument.create({
      data: {
        id: `doc-${candidate1.id}`,
        candidateId: candidate1.id,
        type: 'pdf',
        filename: 'Test_Candidate_One_CV.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 150000,
        storageKey: `sample/${candidate1.id}/doc1`,
        uploadedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    doc2 = await prisma.candidateDocument.create({
      data: {
        id: `doc-${candidate2.id}`,
        candidateId: candidate2.id,
        type: 'pdf',
        filename: 'Test_Candidate_Two_CV.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 160000,
        storageKey: `sample/${candidate2.id}/doc2`,
        uploadedAt: new Date(),
        updatedAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    // Cleanup
    await prisma.candidateDocument.deleteMany({
      where: { candidateId: { in: [candidate1.id, candidate2.id] } },
    });
    await prisma.candidate.deleteMany({
      where: { id: { in: [candidate1.id, candidate2.id] } },
    });
  });

  it('should fetch candidate list with documents', async () => {
    // Fetch all candidates
    const allCandidates = await prisma.candidate.findMany({
      include: {
        candidateDocuments: { orderBy: { uploadedAt: 'desc' } },
      },
    });

    expect(allCandidates.length).toBeGreaterThanOrEqual(2);
    
    // Verify test candidates are in the list
    const testCand1 = allCandidates.find((c) => c.id === candidate1.id);
    const testCand2 = allCandidates.find((c) => c.id === candidate2.id);

    expect(testCand1).toBeDefined();
    expect(testCand2).toBeDefined();
  });

  it('should include documents array for candidate with CV', async () => {
    const candidate = await prisma.candidate.findUnique({
      where: { id: candidate1.id },
      include: {
        candidateDocuments: { orderBy: { uploadedAt: 'desc' } },
      },
    });

    expect(candidate).toBeDefined();
    expect(candidate!.candidateDocuments).toBeDefined();
    expect(candidate!.candidateDocuments.length).toBe(1);
    expect(candidate!.candidateDocuments[0].filename).toBe('Test_Candidate_One_CV.pdf');
    expect(candidate!.candidateDocuments[0].candidateId).toBe(candidate1.id);
  });

  it('should ensure each document belongs to correct candidate', async () => {
    // Fetch both candidates
    const cand1 = await prisma.candidate.findUnique({
      where: { id: candidate1.id },
      include: { candidateDocuments: true },
    });

    const cand2 = await prisma.candidate.findUnique({
      where: { id: candidate2.id },
      include: { candidateDocuments: true },
    });

    // Verify documents are not mixed
    const doc1Ids = cand1!.candidateDocuments.map((d) => d.id);
    const doc2Ids = cand2!.candidateDocuments.map((d) => d.id);

    expect(doc1Ids).not.toContain(doc2.id);
    expect(doc2Ids).not.toContain(doc1.id);
  });

  it('should enforce candidateId ownership in documents', async () => {
    const cand1Docs = await prisma.candidateDocument.findMany({
      where: { candidateId: candidate1.id },
    });

    const cand2Docs = await prisma.candidateDocument.findMany({
      where: { candidateId: candidate2.id },
    });

    // All documents should have correct candidateId
    cand1Docs.forEach((doc) => {
      expect(doc.candidateId).toBe(candidate1.id);
    });

    cand2Docs.forEach((doc) => {
      expect(doc.candidateId).toBe(candidate2.id);
    });
  });

  it('should handle empty document list gracefully', async () => {
    // Create a candidate without documents
    const noCvCandidate = await prisma.candidate.create({
      data: {
        id: `cand-no-cv-${Date.now()}`,
        name: 'No CV Candidate',
        email: 'nocv@example.com',
        processingStatus: 'processing',
        receivedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    const fetched = await prisma.candidate.findUnique({
      where: { id: noCvCandidate.id },
      include: { candidateDocuments: true },
    });

    expect(fetched).toBeDefined();
    expect(fetched!.candidateDocuments).toBeDefined();
    expect(fetched!.candidateDocuments.length).toBe(0);

    // Cleanup
    await prisma.candidate.delete({ where: { id: noCvCandidate.id } });
  });
});
