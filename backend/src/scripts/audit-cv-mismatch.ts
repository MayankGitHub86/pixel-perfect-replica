/**
 * Audit script: Detect CV mismatches between legacy resumeUrl and CandidateDocument
 */
import { prisma } from '../lib/db';

async function main() {
  console.log('🔍 Auditing CV Mismatch Between resumeUrl and CandidateDocument\n');

  try {
    // Get the 5 genuine candidates
    const candidates = await prisma.candidate.findMany({
      where: {
        name: {
          in: ['CHIRAYU SHARMA', 'Mayank Pandey', 'Ishita Shah', 'RAVI PUROHIT', 'Ian Hansson'],
        },
      },
      include: {
        candidateDocuments: { orderBy: { uploadedAt: 'desc' } },
      },
    });

    console.log(`Found ${candidates.length} genuine candidates\n`);

    for (const c of candidates) {
      console.log(`\n${'='.repeat(80)}`);
      console.log(`Candidate: ${c.name} (${c.id})`);
      console.log(`Email: ${c.email}`);
      console.log(`${'='.repeat(80)}`);

      // Legacy fields
      console.log(`\nLegacy Fields:`);
      console.log(`  resumeRef: ${c.resumeRef || '(none)'}`);
      console.log(`  resumeFileName: ${c.resumeFileName || '(none)'}`);
      console.log(`  resumeUrl: ${c.resumeUrl || '(none)'}`);

      // CandidateDocument records
      console.log(`\nCandidateDocument Records: ${c.candidateDocuments.length}`);
      for (const doc of c.candidateDocuments) {
        console.log(`  Document ID: ${doc.id}`);
        console.log(`    - candidateId: ${doc.candidateId}`);
        console.log(`    - filename: ${doc.filename}`);
        console.log(`    - type: ${doc.type}`);
        console.log(`    - oneDriveUrl: ${doc.oneDriveUrl || '(none)'}`);
        console.log(`    - storageKey: ${doc.storageKey ? '(present, ' + doc.storageKey.length + ' chars)' : '(none)'}`);
      }

      // Detect mismatch
      console.log(`\n⚠️  MISMATCH CHECK:`);
      
      if (c.resumeUrl && c.candidateDocuments.length > 0) {
        const hasMatchingUrl = c.candidateDocuments.some(d => d.oneDriveUrl === c.resumeUrl);
        if (!hasMatchingUrl) {
          console.log(`  ❌ CRITICAL: resumeUrl does NOT match any CandidateDocument.oneDriveUrl`);
          console.log(`     resumeUrl points to: ${c.resumeUrl}`);
          console.log(`     But document links to: ${c.candidateDocuments[0]?.oneDriveUrl}`);
        } else {
          console.log(`  ✓ resumeUrl matches a CandidateDocument.oneDriveUrl`);
        }
      } else if (c.resumeUrl && c.candidateDocuments.length === 0) {
        console.log(`  ❌ CRITICAL: resumeUrl exists but NO CandidateDocument records`);
        console.log(`     Dashboard will show TWO different sources!`);
      } else if (!c.resumeUrl && c.candidateDocuments.length > 0) {
        console.log(`  ✓ resumeUrl is null, using CandidateDocument only`);
      } else {
        console.log(`  ✓ Both legacy and new fields are empty/consistent`);
      }

      // Check which will render in dashboard
      console.log(`\n📊 Dashboard Rendering:`);
      console.log(`  - Legacy "Resume" panel will render: ${c.resumeUrl ? 'YES' : 'NO'}`);
      console.log(`  - New "Documents" panel will render: ${c.candidateDocuments.length > 0 ? 'YES' : 'NO'}`);
      
      if (c.resumeUrl && c.candidateDocuments.length > 0) {
        console.log(`  ⚠️  BOTH panels will render - potential for confusion!`);
        
        // Check if they point to the same file
        const legacyFile = c.resumeFileName;
        const docFile = c.candidateDocuments[0]?.filename;
        if (legacyFile !== docFile) {
          console.log(`    - Legacy panel shows: ${legacyFile}`);
          console.log(`    - Documents panel shows: ${docFile}`);
          console.log(`    - ❌ DIFFERENT FILES`);
        }
      }
    }

    console.log(`\n${'='.repeat(80)}`);
    console.log(`\n🎯 RECOMMENDATION:`);
    console.log(`\nIf mismatches are found, the dashboard shows conflicting CVs.`);
    console.log(`Frontend must CONSISTENTLY use ONE source:`);
    console.log(`  Option A: Use ONLY CandidateDocument records (recommended for future)`);
    console.log(`  Option B: Use ONLY resumeUrl (requires migrating all to CandidateDocument first)`);
    console.log(`  Option C: Migrate all resumeUrl to CandidateDocument, deprecate resumeUrl\n`);

  } catch (error) {
    console.error('Error:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
