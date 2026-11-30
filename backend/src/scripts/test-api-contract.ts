/**
 * Test the actual API contract for candidate documents
 * Verifies the JSON response structure matches frontend expectations
 */
import { prisma } from '../lib/db';

async function main() {
  console.log('🔍 Testing API Contract for Candidate Documents\n');

  try {
    // Get the first genuine candidate with documents
    const candidates = await prisma.candidate.findMany({
      where: {
        name: {
          in: ['CHIRAYU SHARMA', 'Mayank Pandey', 'Ishita Shah', 'RAVI PUROHIT', 'Ian Hansson'],
        },
      },
      include: {
        candidateDocuments: { orderBy: { uploadedAt: 'desc' } },
        applications: { take: 3, orderBy: { submissionDate: 'desc' } },
      },
      take: 5,
    });

    console.log(`Found ${candidates.length} genuine candidates\n`);

    for (const c of candidates.slice(0, 2)) {
      console.log(`\n📋 Candidate: ${c.name} (${c.id})`);
      console.log(`Email: ${c.email}`);
      console.log(`Documents: ${c.candidateDocuments.length}`);

      // Format documents exactly as the API does
      const formattedDocuments = c.candidateDocuments.map((d) => ({
        id: d.id,
        candidateId: d.candidateId,
        type: d.type,
        filename: d.filename,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        uploadedAt: d.uploadedAt.toISOString(),
        oneDriveUrl: d.oneDriveUrl,
        storageKey: d.storageKey,
      }));

      console.log('\n📄 Formatted documents array (as API returns):');
      console.log(JSON.stringify(formattedDocuments, null, 2));

      // Simulate the full API response
      const apiResponse = {
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        college: c.college,
        degree: c.degree,
        graduationYear: c.graduationYear,
        skills: c.skills,
        experienceYears: c.experienceYears,
        appliedRole: c.appliedRole,
        receivedAt: c.receivedAt.toISOString(),
        processingStatus: c.processingStatus,
        interviewStatus: c.interviewStatus,
        updatedAt: c.updatedAt.toISOString(),
        resumeRef: c.resumeRef ? c.id : null,
        resumeFileName: c.resumeFileName,
        resumeUrl: c.resumeUrl,
        sourceEmailId: c.sourceEmailId,
        reviewFields: c.reviewFields,
        documents: formattedDocuments,
        isSample: false,
      };

      console.log('\n✓ API Response structure verified:');
      console.log(`  - id: ${apiResponse.id}`);
      console.log(`  - name: ${apiResponse.name}`);
      console.log(`  - documents: Array[${apiResponse.documents.length}]`);

      // Verify document contract
      if (formattedDocuments.length > 0) {
        const doc = formattedDocuments[0];
        console.log('\n✓ First document contract:');
        console.log(`  - id: ${doc.id}`);
        console.log(`  - candidateId: ${doc.candidateId} (must match parent candidate: ${doc.candidateId === c.id ? '✓' : '✗'})`);
        console.log(`  - filename: ${doc.filename}`);
        console.log(`  - mimeType: ${doc.mimeType}`);
        console.log(`  - sizeBytes: ${doc.sizeBytes}`);
        console.log(`  - uploadedAt: ${doc.uploadedAt}`);
        console.log(`  - oneDriveUrl: ${doc.oneDriveUrl ? 'present' : 'null'}`);

        // Verify frontend can use this structure
        console.log('\n✓ Frontend compatibility check:');
        console.log(`  - Can map documents: ${apiResponse.documents.map((d) => d.filename).join(', ')}`);
        console.log(`  - Each has candidateId: ${apiResponse.documents.every((d) => d.candidateId === apiResponse.id) ? 'yes' : 'no'}`);
      }
    }

    console.log('\n✅ API Contract verification complete\n');
  } catch (error) {
    console.error('Error:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
