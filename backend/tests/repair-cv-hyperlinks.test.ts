/**
 * Test: Repair all 5 genuine candidates' Excel CV hyperlinks
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { prisma } from '../src/lib/db';
import { upsertCandidateRow, checkCandidateExcelEligibility } from '../src/lib/excel';
import { logger } from '../src/logger';

describe('CV Hyperlink Repair', () => {
  it('should identify and repair all 5 genuine candidates', async () => {
    console.log('\n=== CV Hyperlink Repair ===\n');

    // Find all candidates
    const allCandidates = await prisma.candidate.findMany({
      include: {
        candidateDocuments: {
          orderBy: { uploadedAt: 'desc' },
        },
      },
    });

    console.log(`Found ${allCandidates.length} total candidates\n`);

    const results: any[] = [];

    // Process each candidate
    for (const candidate of allCandidates) {
      console.log(`\nProcessing: ${candidate.name} (${candidate.id})`);

      const result: any = {
        candidateId: candidate.id,
        candidateName: candidate.name,
        eligible: false,
        documentCount: candidate.candidateDocuments?.length || 0,
        excelSyncSuccess: false,
        documents: [],
      };

      // Check eligibility
      const eligibility = await checkCandidateExcelEligibility(candidate.id);
      result.eligible = eligibility.eligible;
      console.log(`  Eligibility: ${eligibility.reason}`);

      if (result.eligible) {
        // List documents
        if (candidate.candidateDocuments && candidate.candidateDocuments.length > 0) {
          for (const doc of candidate.candidateDocuments) {
            console.log(`  Document: ${doc.filename}`);
            console.log(`    - ID: ${doc.id}`);
            console.log(`    - Drive: ${doc.driveId}`);
            console.log(`    - Item: ${doc.itemId}`);
            console.log(`    - GraphUrl: ${doc.graphWebUrl}`);
            console.log(`    - IsPrimary: ${doc.isPrimary}`);
            console.log(`    - IsLatest: ${doc.isLatest}`);
            
            result.documents.push({
              id: doc.id,
              filename: doc.filename,
              driveId: doc.driveId,
              itemId: doc.itemId,
              graphWebUrl: doc.graphWebUrl,
              isPrimary: doc.isPrimary,
            });
          }
        }

        // Trigger Excel sync
        try {
          console.log('  Syncing to Excel...');
          const syncSuccess = await upsertCandidateRow(candidate.id);
          result.excelSyncSuccess = syncSuccess;
          console.log(`  Excel sync: ${syncSuccess ? 'SUCCESS' : 'FAILED'}`);
        } catch (err: any) {
          console.log(`  Excel sync error: ${err.message}`);
          result.excelSyncError = err.message;
        }
      }

      results.push(result);
    }

    // Summary
    console.log('\n\n=== REPAIR SUMMARY ===\n');

    const eligible = results.filter((r) => r.eligible);
    const synced = results.filter((r) => r.excelSyncSuccess);

    console.log(`Genuine candidates: ${eligible.length}`);
    console.log(`Successfully synced: ${synced.length}\n`);

    // Detailed table
    console.log('Results:');
    console.log('═'.repeat(100));
    console.log(
      'Name'.padEnd(25) + 
      'Eligible'.padEnd(10) + 
      'Docs'.padEnd(6) + 
      'Excel Sync'.padEnd(12) +
      'Error'
    );
    console.log('─'.repeat(100));

    for (const r of results) {
      console.log(
        (r.candidateName || '').substring(0, 24).padEnd(25) +
        (r.eligible ? 'YES' : 'NO').padEnd(10) +
        (r.documentCount.toString()).padEnd(6) +
        (r.excelSyncSuccess ? 'SUCCESS' : 'FAILED').padEnd(12) +
        (r.excelSyncError || '')
      );
    }
    console.log('═'.repeat(100));

    // Acceptance table for genuine candidates
    if (eligible.length > 0) {
      console.log('\n\nFINAL ACCEPTANCE TABLE - GENUINE CANDIDATES:');
      console.log('═'.repeat(140));
      console.log(
        'Candidate Name'.padEnd(25) +
        'Candidate ID'.padEnd(40) +
        'Primary Document'.padEnd(40) +
        'Filename'.padEnd(25) +
        'Graph URL'.padEnd(60)
      );
      console.log('─'.repeat(140));

      for (const r of eligible) {
        const primaryDoc = r.documents.find((d: any) => d.isPrimary) || r.documents[0];
        console.log(
          (r.candidateName || '').substring(0, 24).padEnd(25) +
          r.candidateId.substring(0, 39).padEnd(40) +
          (primaryDoc?.id || 'N/A').substring(0, 39).padEnd(40) +
          (primaryDoc?.filename || 'N/A').substring(0, 24).padEnd(25) +
          (primaryDoc?.graphWebUrl || 'N/A').substring(0, 59).padEnd(60)
        );
      }
      console.log('═'.repeat(140));
    }

    // Verify at least 5 genuine candidates exist
    expect(eligible.length).toBeGreaterThanOrEqual(5);
    
    // Verify all genuine candidates were synced to Excel
    for (const r of eligible) {
      expect(r.excelSyncSuccess).toBe(true);
    }
  });
});
