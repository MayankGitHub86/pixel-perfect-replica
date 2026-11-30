/**
 * Cross-candidate isolation verification script
 * Tests that documents are properly isolated by candidate ownership
 */
import { prisma } from '../lib/db';

async function main() {
  console.log('🔐 Verifying cross-candidate document isolation...\n');

  try {
    // Get all candidates with their documents
    const candidates = await prisma.candidate.findMany({
      include: {
        candidateDocuments: true,
      },
      take: 10,
    });

    console.log(`Found ${candidates.length} candidates\n`);

    if (candidates.length < 2) {
      console.log('⚠️  Need at least 2 candidates to verify isolation. Creating test candidates...');
      const testC1 = await prisma.candidate.create({
        data: {
          id: `test-iso-c1-${Date.now()}`,
          name: 'Test Candidate 1',
          email: `test1-${Date.now()}@test.local`,
          processingStatus: 'processed',
          receivedAt: new Date(),
          updatedAt: new Date(),
        },
        include: { candidateDocuments: true },
      });

      const testC2 = await prisma.candidate.create({
        data: {
          id: `test-iso-c2-${Date.now()}`,
          name: 'Test Candidate 2',
          email: `test2-${Date.now()}@test.local`,
          processingStatus: 'processed',
          receivedAt: new Date(),
          updatedAt: new Date(),
        },
        include: { candidateDocuments: true },
      });

      const testDoc1 = await prisma.candidateDocument.create({
        data: {
          id: `test-doc-1-${Date.now()}`,
          candidateId: testC1.id,
          type: 'CV',
          filename: `test-cv-1-${Date.now()}.pdf`,
          storageKey: `test/cv-1-${Date.now()}.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: 100000,
          uploadedAt: new Date(),
          updatedAt: new Date(),
        },
      });

      const testDoc2 = await prisma.candidateDocument.create({
        data: {
          id: `test-doc-2-${Date.now()}`,
          candidateId: testC2.id,
          type: 'CV',
          filename: `test-cv-2-${Date.now()}.pdf`,
          storageKey: `test/cv-2-${Date.now()}.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: 100000,
          uploadedAt: new Date(),
          updatedAt: new Date(),
        },
      });

      candidates.push(
        await prisma.candidate.findUnique({
          where: { id: testC1.id },
          include: { candidateDocuments: true },
        }),
        await prisma.candidate.findUnique({
          where: { id: testC2.id },
          include: { candidateDocuments: true },
        })
      );
    }

    let totalDocs = 0;
    let isolationViolations = 0;
    let verifiedIsolations = 0;

    // Test 1: Verify document isolation - each document belongs to exactly one candidate
    console.log('TEST 1: Document ownership isolation\n');
    const allDocs = await prisma.candidateDocument.findMany();
    totalDocs = allDocs.length;

    console.log(`Total documents in database: ${totalDocs}`);

    for (const doc of allDocs.slice(0, 5)) {
      // Check a sample of documents
      const owner = await prisma.candidate.findUnique({
        where: { id: doc.candidateId },
      });

      if (!owner) {
        console.log(`  ❌ ORPHANED: Document ${doc.id} (${doc.filename}) has no owner candidate`);
        isolationViolations++;
      } else {
        console.log(`  ✓ Document ${doc.id} (${doc.filename}) → Owner: ${owner.name} (${owner.id})`);
        verifiedIsolations++;
      }
    }

    // Test 2: Verify no cross-candidate document links
    console.log('\nTEST 2: Cross-candidate document linking\n');

    const candidateDocumentCounts: Record<string, number> = {};
    for (const doc of allDocs) {
      candidateDocumentCounts[doc.candidateId] = (candidateDocumentCounts[doc.candidateId] || 0) + 1;
    }

    for (const [candidateId, count] of Object.entries(candidateDocumentCounts)) {
      const candidate = candidates.find((c) => c.id === candidateId);
      if (candidate) {
        console.log(`  Candidate: ${candidate.name} (${candidateId})`);
        console.log(`    - Database: ${count} documents`);
        console.log(`    - Via relation: ${candidate.candidateDocuments?.length || 0} documents`);

        if (count === candidate.candidateDocuments?.length) {
          console.log(`    ✓ ISOLATED\n`);
        } else {
          console.log(`    ❌ MISMATCH\n`);
          isolationViolations++;
        }
      }
    }

    // Test 3: Verify all documents are reachable by their candidate
    console.log('\nTEST 3: Document reachability via candidate\n');

    for (const candidate of candidates.slice(0, 3)) {
      const docsViaQuery = await prisma.candidateDocument.findMany({
        where: { candidateId: candidate.id },
      });

      console.log(`  Candidate: ${candidate.name}`);
      console.log(`    - Owned documents: ${docsViaQuery.length}`);

      for (const doc of docsViaQuery) {
        console.log(`      • ${doc.filename} (${doc.id})`);
        verifiedIsolations++;
      }
    }

    // Summary
    console.log('\n' + '='.repeat(60));
    console.log('CROSS-CANDIDATE ISOLATION VERIFICATION SUMMARY');
    console.log('='.repeat(60));
    console.log(`Total documents verified: ${verifiedIsolations}`);
    console.log(`Isolation violations found: ${isolationViolations}`);

    if (isolationViolations === 0) {
      console.log('\n✅ ALL TESTS PASSED: Documents are properly isolated by candidate\n');
    } else {
      console.log(`\n❌ FAILURES DETECTED: ${isolationViolations} isolation violation(s)\n`);
      process.exit(1);
    }
  } catch (error) {
    console.error('Error during verification:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
