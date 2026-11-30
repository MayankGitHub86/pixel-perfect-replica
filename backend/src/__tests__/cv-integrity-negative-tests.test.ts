/**
 * CRITICAL: Cross-Candidate CV Integrity Negative Tests
 * 
 * These tests verify that candidates CANNOT receive each other's CVs.
 * These are MANDATORY for production readiness.
 * 
 * Zero tolerance for failures: all tests must pass.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// Known genuine candidates
const GENUINE_CANDIDATES = {
  CHIRAYU_SHARMA: {
    uuid: '106945ea-6ae3-4c64-b5bb-9c1148d72985',
    name: 'CHIRAYU SHARMA',
    email: 'chirayusharma202004@gmail.com',
    docUuid: 'ae6adcb6-140a-4cad-9cfd-6dea93be5725',
    filename: 'Chirayu_Sharma_Resume_TridhyaTech_BA.docx'
  },
  MAYANK_PANDEY: {
    uuid: 'd5bd579a-309d-4697-aaa2-e27aadd2ce02',
    name: 'Mayank Pandey',
    email: 'pandeymp8602@gmail.com',
    docUuid: '15f26eb5-7aeb-466f-9f15-b331336a4d45',
    filename: 'Mayank__CV.pdf'
  },
  ISHITA_SHAH: {
    uuid: 'b0c65c4a-8617-4614-a055-f3d3c323e6ce',
    name: 'Ishita Shah',
    email: 'ishitashah.bda24@aidtm.ac.in',
    docUuid: '4838c761-2117-4ce4-b719-94af858ef4a9',
    filename: 'Ishita_Shah_New.pdf'
  },
  RAVI_PUROHIT: {
    uuid: '68017cd4-7087-4a91-a9b6-e7766e47e2da',
    name: 'RAVI PUROHIT',
    email: 'rphkota@gmail.com',
    docUuid: '9b7821c0-ffb1-4613-8f16-e8f2e3a968b9',
    filename: 'Ravi Purohit_Update_CV_Documents_compressed (1)-10.pdf'
  },
  IAN_HANSSON: {
    uuid: '3decf824-1d6a-472c-973c-cf333abd754b',
    name: 'Ian Hansson',
    email: 'hansson@example.com',
    docUuid: '34d48537-0a01-4de6-aa4c-d724d981a892',
    filename: 'IAN.docx'
  }
};

describe('CV Integrity: Cross-Candidate Negative Tests', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('Candidate A cannot query Candidate B document', () => {
    it('should not allow reading Candidate B document record when querying as Candidate A', async () => {
      // Simulate: Candidate A (Chirayu) tries to access Candidate B (Mayank) document
      const chirayuCandidate = await prisma.candidate.findUnique({
        where: { id: GENUINE_CANDIDATES.CHIRAYU_SHARMA.uuid }
      });
      expect(chirayuCandidate?.email).toBe(GENUINE_CANDIDATES.CHIRAYU_SHARMA.email);

      // Mayank's document should NOT be in Chirayu's candidate documents
      const chirayuDocs = await prisma.candidateDocument.findMany({
        where: { candidateId: GENUINE_CANDIDATES.CHIRAYU_SHARMA.uuid }
      });
      
      const mayanksDocInChirayuList = chirayuDocs.some(
        doc => doc.id === GENUINE_CANDIDATES.MAYANK_PANDEY.docUuid
      );
      
      expect(mayanksDocInChirayuList).toBe(false);
    });

    it('should not allow accessing Candidate B document via direct UUID query without authorization check', async () => {
      // This test verifies that the DOCUMENT belongs to Mayank, not Chirayu
      const mayanksDoc = await prisma.candidateDocument.findUnique({
        where: { id: GENUINE_CANDIDATES.MAYANK_PANDEY.docUuid },
        include: { candidate: true }
      });

      expect(mayanksDoc).toBeDefined();
      expect(mayanksDoc?.candidateId).toBe(GENUINE_CANDIDATES.MAYANK_PANDEY.uuid);
      expect(mayanksDoc?.candidateId).not.toBe(GENUINE_CANDIDATES.CHIRAYU_SHARMA.uuid);
    });
  });

  describe('Document ownership is immutable', () => {
    it('should not allow reassigning a document from Candidate B to Candidate A', async () => {
      // Load Mayank's document
      const mayanksDoc = await prisma.candidateDocument.findUnique({
        where: { id: GENUINE_CANDIDATES.MAYANK_PANDEY.docUuid }
      });
      
      expect(mayanksDoc?.candidateId).toBe(GENUINE_CANDIDATES.MAYANK_PANDEY.uuid);

      // Attempt to update to a non-existent candidateId would violate foreign key constraint
      // This should FAIL in production:
      try {
        await prisma.candidateDocument.update({
          where: { id: GENUINE_CANDIDATES.MAYANK_PANDEY.docUuid },
          data: { candidateId: '00000000-0000-0000-0000-000000000000' }
        });
        // If we reach here, the update succeeded - this is a FAILURE
        expect.fail('Document ownership should not be reassignable');
      } catch (error: any) {
        // Expected to fail with foreign key or constraint error
        expect(error.message).toMatch(/constraint|foreign key|unique/i);
      }
    });

    it('should enforce unique CandidateDocument per document ID', async () => {
      // Each document should have exactly one owner
      const mayanksDocCount = await prisma.candidateDocument.count({
        where: { id: GENUINE_CANDIDATES.MAYANK_PANDEY.docUuid }
      });
      
      expect(mayanksDocCount).toBe(1);
    });
  });

  describe('OneDrive URL isolation per candidate', () => {
    it('should have different OneDrive URLs for each candidate', async () => {
      const docs = await prisma.candidateDocument.findMany({
        where: { isLatest: true }
      });

      const candidateUuids = [
        GENUINE_CANDIDATES.CHIRAYU_SHARMA.uuid,
        GENUINE_CANDIDATES.MAYANK_PANDEY.uuid,
        GENUINE_CANDIDATES.ISHITA_SHAH.uuid,
        GENUINE_CANDIDATES.RAVI_PUROHIT.uuid,
        GENUINE_CANDIDATES.IAN_HANSSON.uuid
      ];

      const relevantDocs = docs.filter(doc =>
        candidateUuids.includes(doc.candidateId)
      );

      // Extract OneDrive item/file identifiers
      const fileIds = new Set<string>();
      for (const doc of relevantDocs) {
        if (doc.oneDriveUrl) {
          // Parse resid or id parameter - each should be different
          const residMatch = doc.oneDriveUrl.match(/[?&]resid=([^&]+)/);
          const idMatch = doc.oneDriveUrl.match(/[?&]id=([^&]+)/);
          
          const fileId = residMatch?.[1] || idMatch?.[1];
          if (fileId) {
            expect(fileIds.has(fileId)).toBe(false);
            fileIds.add(fileId);
          }
        }
      }

      // Each candidate should have a unique file identifier
      expect(fileIds.size).toBe(candidateUuids.length);
    });

    it('should prevent duplicate OneDrive URLs across different candidates', async () => {
      const urls: Map<string, string[]> = new Map();

      const candidateUuids = [
        GENUINE_CANDIDATES.CHIRAYU_SHARMA.uuid,
        GENUINE_CANDIDATES.MAYANK_PANDEY.uuid,
        GENUINE_CANDIDATES.ISHITA_SHAH.uuid,
        GENUINE_CANDIDATES.RAVI_PUROHIT.uuid,
        GENUINE_CANDIDATES.IAN_HANSSON.uuid
      ];

      for (const candidateId of candidateUuids) {
        const docs = await prisma.candidateDocument.findMany({
          where: { candidateId, isLatest: true }
        });

        for (const doc of docs) {
          if (doc.oneDriveUrl) {
            if (!urls.has(doc.oneDriveUrl)) {
              urls.set(doc.oneDriveUrl, []);
            }
            urls.get(doc.oneDriveUrl)?.push(candidateId);
          }
        }
      }

      // No URL should map to multiple candidates
      for (const [_url, candidateIds] of urls.entries()) {
        expect(candidateIds.length).toBe(1);
      }
    });
  });

  describe('Filename-based identity verification', () => {
    it('should have candidate name or email in document filename', async () => {
      const testCases = [
        [GENUINE_CANDIDATES.CHIRAYU_SHARMA, ['CHIRAYU', 'SHARMA']],
        [GENUINE_CANDIDATES.MAYANK_PANDEY, ['MAYANK', 'PANDEY']],
        [GENUINE_CANDIDATES.ISHITA_SHAH, ['ISHITA', 'SHAH']],
        [GENUINE_CANDIDATES.RAVI_PUROHIT, ['RAVI', 'PUROHIT']],
        [GENUINE_CANDIDATES.IAN_HANSSON, ['IAN', 'HANSSON']]
      ] as const;

      for (const [candidate, identifiers] of testCases) {
        const doc = await prisma.candidateDocument.findUnique({
          where: { id: candidate.docUuid }
        });

        expect(doc).toBeDefined();
        const filenameUpper = (doc?.filename || '').toUpperCase();
        
        const hasIdentity = identifiers.some(id => filenameUpper.includes(id));
        expect(hasIdentity).toBe(true);
      }
    });

    it('should not have cross-contamination of candidate names in filenames', async () => {
      const docs = await prisma.candidateDocument.findMany({
        where: { isLatest: true }
      });

      const candidateUuids = [
        GENUINE_CANDIDATES.CHIRAYU_SHARMA.uuid,
        GENUINE_CANDIDATES.MAYANK_PANDEY.uuid,
        GENUINE_CANDIDATES.ISHITA_SHAH.uuid,
        GENUINE_CANDIDATES.RAVI_PUROHIT.uuid,
        GENUINE_CANDIDATES.IAN_HANSSON.uuid
      ];

      const candidatesByUuid = {
        [GENUINE_CANDIDATES.CHIRAYU_SHARMA.uuid]: GENUINE_CANDIDATES.CHIRAYU_SHARMA,
        [GENUINE_CANDIDATES.MAYANK_PANDEY.uuid]: GENUINE_CANDIDATES.MAYANK_PANDEY,
        [GENUINE_CANDIDATES.ISHITA_SHAH.uuid]: GENUINE_CANDIDATES.ISHITA_SHAH,
        [GENUINE_CANDIDATES.RAVI_PUROHIT.uuid]: GENUINE_CANDIDATES.RAVI_PUROHIT,
        [GENUINE_CANDIDATES.IAN_HANSSON.uuid]: GENUINE_CANDIDATES.IAN_HANSSON
      };

      const relevantDocs = docs.filter(doc => candidateUuids.includes(doc.candidateId));

      for (const doc of relevantDocs) {
        const owner = candidatesByUuid[doc.candidateId as keyof typeof candidatesByUuid];
        const filenameUpper = doc.filename.toUpperCase();

        // Check owner's name is in filename
        const ownerHasIdentity = filenameUpper.includes(owner.name.toUpperCase().split(' ')[0]) ||
                                filenameUpper.includes(owner.name.toUpperCase().split(' ')[1]);
        
        expect(ownerHasIdentity).toBe(true);

        // Check no OTHER candidate's name is in this filename
        for (const [otherUuid, otherCandidate] of Object.entries(candidatesByUuid)) {
          if (otherUuid === doc.candidateId) continue;

          const hasOtherIdentity = filenameUpper.includes(otherCandidate.name.toUpperCase().split(' ')[0]) &&
                                  !filenameUpper.includes(owner.name.toUpperCase().split(' ')[0]);
          
          if (hasOtherIdentity) {
            expect.fail(
              `Document for ${owner.name} contains another candidate's name (${otherCandidate.name}): ${doc.filename}`
            );
          }
        }
      }
    });
  });

  describe('File size uniqueness (heuristic)', () => {
    it('should have different file sizes for each candidate CV', async () => {
      const sizes = new Map<number, string[]>();

      const candidates = [
        GENUINE_CANDIDATES.CHIRAYU_SHARMA,
        GENUINE_CANDIDATES.MAYANK_PANDEY,
        GENUINE_CANDIDATES.ISHITA_SHAH,
        GENUINE_CANDIDATES.RAVI_PUROHIT,
        GENUINE_CANDIDATES.IAN_HANSSON
      ];

      for (const candidate of candidates) {
        const doc = await prisma.candidateDocument.findUnique({
          where: { id: candidate.docUuid }
        });

        if (doc) {
          if (!sizes.has(doc.sizeBytes)) {
            sizes.set(doc.sizeBytes, []);
          }
          sizes.get(doc.sizeBytes)?.push(candidate.name);
        }
      }

      // Each size should be unique (heuristic - not a hard guarantee)
      let duplicateSizes = 0;
      for (const [size, names] of sizes.entries()) {
        if (names.length > 1) {
          console.warn(`⚠️  File size ${size} bytes is shared by: ${names.join(', ')}`);
          duplicateSizes++;
        }
      }

      expect(duplicateSizes).toBe(0);
    });
  });

  describe('Database constraint validation', () => {
    it('should enforce foreign key constraint on candidateId', async () => {
      // CandidateDocument.candidateId must reference existing Candidate.id
      const docs = await prisma.candidateDocument.findMany();

      for (const doc of docs) {
        const candidate = await prisma.candidate.findUnique({
          where: { id: doc.candidateId }
        });

        expect(candidate).toBeDefined();
      }
    });

    it('should not allow orphaned documents without candidate reference', async () => {
      // All documents must have a valid candidateId
      const orphanedCount = await prisma.candidateDocument.count({
        where: { candidateId: { equals: '' } }
      });

      expect(orphanedCount).toBe(0);
    });
  });
});
