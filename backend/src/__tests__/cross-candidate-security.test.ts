/**
 * Cross-candidate security tests
 * Verifies that one candidate cannot access another candidate's documents
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../lib/db';
import request from 'supertest';
import { app } from '../server'; // Import your Express app

describe('Cross-Candidate Security Tests', () => {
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

  it('Candidate 1 can access their own document', async () => {
    const res = await request(app)
      .get(`/api/candidates/${candidate1.id}/documents/${doc1.id}/download`)
      .expect(200);

    expect(res.status).toBe(200);
  });

  it('Candidate 1 cannot access Candidate 2\'s document', async () => {
    const res = await request(app)
      .get(`/api/candidates/${candidate1.id}/documents/${doc2.id}/download`)
      .expect(404);

    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe('NOT_FOUND');
  });

  it('Candidate 2 cannot access Candidate 1\'s document', async () => {
    const res = await request(app)
      .get(`/api/candidates/${candidate2.id}/documents/${doc1.id}/download`)
      .expect(404);

    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe('NOT_FOUND');
  });

  it('Candidate detail API only returns own documents', async () => {
    const res = await request(app)
      .get(`/api/candidates/${candidate1.id}`)
      .expect(200);

    expect(res.body.documents).toHaveLength(1);
    expect(res.body.documents[0].id).toBe(doc1.id);
    expect(res.body.documents[0].candidateId).toBe(candidate1.id);
  });

  it('Non-existent document returns 404 for valid candidate', async () => {
    const res = await request(app)
      .get(`/api/candidates/${candidate1.id}/documents/nonexistent/download`)
      .expect(404);

    expect(res.status).toBe(404);
  });

  it('Invalid candidate ID returns 404', async () => {
    const res = await request(app)
      .get(`/api/candidates/invalid-id/documents/${doc1.id}/download`)
      .expect(404);

    expect(res.status).toBe(404);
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
});
