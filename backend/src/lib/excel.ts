// backend/src/lib/excel.ts
// Real Microsoft OneDrive Excel workbook integration.
// Implements workbook creation, worksheet/table setup, and candidate upsert.

import { prisma } from './db';
import { decrypt } from './crypto';
import { refreshAccessToken } from './tokenRefresh';
import { logger } from '../logger';
import { config } from '../config';
import { ExcelWorkbook } from '@prisma/client';
import { formatDegreeForExcel, formatCollegeForExcel, formatGraduationYearForExcel } from './educationExtractor';
import { randomUUID } from 'crypto';
// Using global fetch (Node 18+). No external import needed.

// Helper to get the latest valid access token (refresh if needed)
export async function getAccessToken(): Promise<string> {
  const conn = await prisma.mailboxConnection.findFirst({ orderBy: { createdAt: 'desc' } });
  if (!conn) throw new Error('No mailbox connection found');
  if (new Date() >= new Date(conn.tokenExpiresAt.getTime() - 60000)) {
    await refreshAccessToken(conn.id);
    const refreshed = await prisma.mailboxConnection.findUnique({ where: { id: conn.id } });
    if (!refreshed) throw new Error('Failed to refresh token');
    return decrypt(refreshed.accessToken);
  }
  return decrypt(conn.accessToken);
}

// ------------- Workbook handling -----------------
export async function ensureWorkbookExists(): Promise<ExcelWorkbook> {
  const token = await getAccessToken();
  // Check if workbook already stored in DB
  const existing = await prisma.excelWorkbook.findFirst();
  if (existing) return existing;

  // List root children to find the recovery or master workbook
  const listRes = await fetch('https://graph.microsoft.com/v1.0/me/drive/root/children', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!listRes.ok) {
    const body = await listRes.text();
    throw new Error(`OneDrive list root failed: ${listRes.status} ${body}`);
  }
  const listData: any = await listRes.json();
  const found = listData.value?.find((i: any) => i.name === 'Candidate_Master_RealData.xlsx') ||
                listData.value?.find((i: any) => i.name === 'Candidate_Master_Recovery_V2.xlsx') ||
                listData.value?.find((i: any) => i.name === 'Candidate_Master_Recovery.xlsx') ||
                listData.value?.find((i: any) => i.name === 'Candidate_Master.xlsx');
  if (found) {
    const wb = await prisma.excelWorkbook.create({
      data: { 
        id: randomUUID(),
        driveItemId: found.id, 
        webUrl: found.webUrl,
        updatedAt: new Date(),
      },
    });
    return wb;
  }

  throw new Error('No valid Candidate workbook found in OneDrive root.');
}

export const CANDIDATE_TABLE_COLUMNS = [
  'id',
  'name',
  'email',
  'phone',
  'location',
  'appliedRole',
  'degree',
  'college',
  'graduationYear',
  'experienceYears',
  'skills',
  'confidenceScore',
  'reviewStatus',
  'applicationStatus',
  'sourceEmailId',
  'receivedAt',
  'updatedAt',
  'resumeFileName',
  'resumeLink',
  'sourceEmailSubject',
  'sourceEmailReceivedAt',
  'extractionStatus',
];

export const EXCEL_DATE_TIME_FORMAT = 'dd-mm-yyyy hh:mm:ss AM/PM';

/**
 * Resolves the backend public URL for use in Excel hyperlinks.
 * - Requires BACKEND_PUBLIC_URL to be explicitly configured with a valid public HTTP(S) URL.
 * - Never returns a localhost URL or loopback address, ensuring that OneDrive
 *   workbooks (which are hosted in Microsoft 365 cloud) never receive broken localhost links.
 * - If BACKEND_PUBLIC_URL is not set, empty, or points to localhost/127.0.0.1, returns null.
 * - When null, the Excel resume hyperlink cell remains cleanly blank ("") until the actual
 *   production deployment domain is configured.
 */
export function getBackendPublicUrl(): string | null {
  const explicit = config.BACKEND_PUBLIC_URL?.trim();
  if (explicit && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(explicit)) {
    // Strip trailing slash for consistency
    return explicit.replace(/\/+$/, '');
  }
  return null;
}

/**
 * Converts a JS Date, timestamp string, or null/undefined to an Excel date-time serial number.
 * Days since 1899-12-30 (accounting for Lotus 1-2-3 1900 leap-year bug: 25569 days between 1899-12-30 and 1970-01-01).
 * Preserves the exact timestamp without artificial timezone shifting.
 */
export function toExcelSerialDate(dateInput: Date | string | null | undefined): number | string {
  if (!dateInput) return '';
  if (typeof dateInput === 'number') return dateInput;
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (isNaN(d.getTime())) return '';

  const msPerDay = 86400000;
  return 25569 + (d.getTime() / msPerDay);
}

/**
 * Ensures table column number format is set to dd-mm-yyyy hh:mm:ss AM/PM for receivedAt, updatedAt, and sourceEmailReceivedAt.
 */
export async function ensureDateColumnsFormatting(base: string, token: string): Promise<void> {
  for (const colName of ['receivedAt', 'updatedAt', 'sourceEmailReceivedAt']) {
    try {
      const colRangeRes = await fetch(`${base}/tables/CandidateTable/columns('${colName}')/dataBodyRange`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (colRangeRes.ok) {
        const colRangeData: any = await colRangeRes.json();
        const rowCount = colRangeData.values?.length || 0;
        if (rowCount > 0) {
          const numberFormat = new Array(rowCount).fill([EXCEL_DATE_TIME_FORMAT]);
          await fetch(`${base}/tables/CandidateTable/columns('${colName}')/dataBodyRange`, {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ numberFormat }),
          });
        }
      }
    } catch (err: any) {
      logger.warn({ colName, err: err.message }, 'Failed to apply date format to table column');
    }
  }
}

// Ensure worksheet "Candidates" and table "CandidateTable" with required columns exist
export async function ensureWorksheetAndTable(driveItemId: string): Promise<string[]> {
  const token = await getAccessToken();
  const base = `https://graph.microsoft.com/v1.0/me/drive/items/${driveItemId}/workbook`;

  // 1. Check if worksheet "Candidates" exists
  const wsListRes = await fetch(`${base}/worksheets`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (wsListRes.ok) {
    const wsListData: any = await wsListRes.json();
    const wsFound = wsListData.value?.find((w: any) => w.name === 'Candidates');
    if (!wsFound) {
      const addWsRes = await fetch(`${base}/worksheets/add`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Candidates' }),
      });
      if (!addWsRes.ok && addWsRes.status !== 409) {
        const body = await addWsRes.text();
        throw new Error(`Create worksheet failed: ${addWsRes.status} ${body}`);
      }
    }
  }

  // 2. Check if table "CandidateTable" exists
  const tableListRes = await fetch(`${base}/tables`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (tableListRes.ok) {
    const tableListData: any = await tableListRes.json();
    const tableFound = tableListData.value?.find((t: any) => t.name === 'CandidateTable');
    if (!tableFound) {
      const addTableRes = await fetch(`${base}/tables/add`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address: 'Candidates!A1:V1',
          hasHeaders: true,
        }),
      });
      if (addTableRes.ok) {
        const addedTable: any = await addTableRes.json();
        await fetch(`${base}/tables/${addedTable.id}`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'CandidateTable' }),
        });
      }
    } else {
      // Ensure all 22 columns are present in existing CandidateTable
      const colsRes = await fetch(`${base}/tables/CandidateTable/columns`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (colsRes.ok) {
        const colsData: any = await colsRes.json();
        const existingCols: string[] = (colsData.value || []).map((c: any) => c.name);
        const existingColNames = new Set(existingCols);
        for (const colName of CANDIDATE_TABLE_COLUMNS) {
          if (!existingColNames.has(colName)) {
            await fetch(`${base}/tables/CandidateTable/columns/add`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: colName }),
            });
            existingCols.push(colName);
          }
        }
        return existingCols;
      }
    }
  }
  return [];
}

// ----- Candidate Eligibility for Production Excel Sync -----

export interface CandidateEligibilityResult {
  eligible: boolean;
  reason: string;
}

/**
 * Checks whether a candidate record is genuine and eligible to enter the production Excel workbook.
 *
 * Rules:
 * - Rejects any candidate with explicit synthetic indicators (e.g. name containing '[DEV-SYNTHETIC]', email on 'synthetic.dev').
 * - Rejects synthetic source email IDs (e.g. 'SYNTH-MSG-*').
 * - Rejects candidates lacking a sourceEmailId (provenance requirement).
 * - Requires candidate's sourceEmailId to resolve to an actual EmailMessage record in PostgreSQL.
 * - Requires the linked EmailMessage to not be synthetic.
 * - Allows genuine candidates with verified Outlook provenance.
 */
export async function checkCandidateExcelEligibility(
  candidateId: string
): Promise<CandidateEligibilityResult> {
  const candidate = await prisma.candidate.findUnique({
    where: { id: candidateId },
  });

  if (!candidate) {
    return { eligible: false, reason: `Candidate ${candidateId} not found in database` };
  }

  // 1. Synthetic name check
  if (candidate.name && /\[DEV-SYNTHETIC\]/i.test(candidate.name)) {
    return { eligible: false, reason: 'Candidate marked with synthetic test name prefix' };
  }

  // 2. Synthetic email domain check
  if (candidate.email && /@synthetic\.dev$/i.test(candidate.email)) {
    return { eligible: false, reason: 'Candidate email belongs to synthetic test domain' };
  }

  // 3. Synthetic source ID prefix check
  if (candidate.sourceEmailId && /^SYNTH-/i.test(candidate.sourceEmailId)) {
    return { eligible: false, reason: 'Candidate has synthetic sourceEmailId (SYNTH-*)' };
  }

  // 4. Source provenance requirement
  if (!candidate.sourceEmailId) {
    return { eligible: false, reason: 'Candidate lacks sourceEmailId provenance link' };
  }

  // 5. Verify candidate is linked to an actual EmailMessage in PostgreSQL
  // Use candidateId lookup (not sourceEmailId) because sourceEmailId may contain email address, not UUID
  const emailMessage = await prisma.emailMessage.findFirst({
    where: {
      candidateId: candidate.id,
    },
  });

  if (!emailMessage) {
    return {
      eligible: false,
      reason: `No EmailMessage found linked to candidateId "${candidate.id}"`,
    };
  }

  // 6. Verify linked EmailMessage is not a synthetic test message
  if (
    emailMessage.messageId.startsWith('SYNTH-') ||
    emailMessage.fromEmail.endsWith('@synthetic.dev') ||
    /\[DEV-SYNTHETIC\]/i.test(emailMessage.subject)
  ) {
    return {
      eligible: false,
      reason: 'Linked EmailMessage record is marked as synthetic test data',
    };
  }

  return { eligible: true, reason: 'Verified genuine candidate with valid Outlook provenance' };
}

// ----- Candidate upsert -----
export async function upsertCandidateRow(candidateId: string): Promise<boolean> {
  // Pre-flight check: Ensure candidate is eligible for production Excel sync
  const eligibility = await checkCandidateExcelEligibility(candidateId);
  if (!eligibility.eligible) {
    logger.info(
      { candidateId, reason: eligibility.reason },
      'Skipping Excel synchronization: Candidate not eligible for production workbook'
    );
    return false;
  }

  const token = await getAccessToken();
  const workbook = await ensureWorkbookExists();
  const tableCols = await ensureWorksheetAndTable(workbook.driveItemId);
  const base = `https://graph.microsoft.com/v1.0/me/drive/items/${workbook.driveItemId}/workbook`;

  // Fetch candidate from DB (including education records and documents)
  const candidate = await prisma.candidate.findUnique({
    where: { id: candidateId },
    include: { 
      attachments: true,
      candidateEducation: {
        orderBy: [
          { degree: 'desc' }, // PhD > Masters > Bachelors
          { completionYear: 'desc' }, // Newest first
        ],
      },
      candidateDocuments: {
        orderBy: { uploadedAt: 'desc' },
      },
    },
  });
  if (!candidate) throw new Error(`Candidate ${candidateId} not found`);

  // Fetch source email for provenance
  // Note: sourceEmailId now contains the actual sender email address, not a UUID
  // Look up the EmailMessage by candidateId instead
  let sourceEmail: { subject: string; receivedAt: Date; fromEmail?: string } | null = null;
  sourceEmail = await prisma.emailMessage.findFirst({
    where: { candidateId: candidate.id },
    orderBy: { receivedAt: 'desc' }
  });

  // Ensure OneDrive resume upload if needed
  let resumeHyperlink = '';
  
  // PRIMARY CV SELECTION: Use verified primary document
  const primaryDoc = await prisma.candidateDocument.findFirst({
    where: {
      candidateId: candidate.id,
      isPrimary: true,
      isLatest: true,
    },
  });

  if (primaryDoc && primaryDoc.graphWebUrl) {
    // Use primary document's verified Graph URL
    resumeHyperlink = `=HYPERLINK("${primaryDoc.graphWebUrl}", "View CV — ${primaryDoc.filename}")`;
  } else if (candidate.resumeUrl) {
    // Fallback to legacy resumeUrl if no primary document
    resumeHyperlink = `=HYPERLINK("${candidate.resumeUrl}", "View Resume")`;
  } else {
    // No document available
    resumeHyperlink = '';
  }

  // ===== FORMAT EDUCATION FOR ALL THREE EXCEL COLUMNS =====
  // Convert CandidateEducation records to formatted strings for degree, college, graduationYear columns
  // CRITICAL: Maintain consistent order across all three columns - each position corresponds to same education record
  
  let degreeValue = '';
  let collegeValue = '';
  let graduationYearValue = '';
  
  if (candidate.candidateEducation && candidate.candidateEducation.length > 0) {
    // Map Prisma CandidateEducation to EducationQualification format
    const educationQualifications = candidate.candidateEducation.map((edu: any) => ({
      degree: edu.degree,
      specialization: edu.specialization || undefined,
      institution: edu.institution || undefined,
      startYear: edu.startYear || undefined,
      completionYear: edu.completionYear || undefined,
      expectedYear: edu.expectedYear || undefined,
      status: (edu.status as 'completed' | 'pursuing' | 'discontinued' | 'unclear') || 'unclear',
      confidence: edu.confidence,
      sourceText: edu.sourceText || '',
      pageNumber: edu.pageNumber || undefined,
    }));
    
    // Format all three columns with consistent ordering
    degreeValue = formatDegreeForExcel(educationQualifications);
    collegeValue = formatCollegeForExcel(educationQualifications);
    graduationYearValue = formatGraduationYearForExcel(educationQualifications);
  }

  // Fallback to legacy single-value fields if no advanced education data
  if (!degreeValue) degreeValue = candidate.degree ?? '';
  if (!collegeValue) collegeValue = candidate.college ?? '';
  if (!graduationYearValue) graduationYearValue = candidate.graduationYear?.toString() ?? '';

  // Build row mapping candidate fields to columns
  const fieldMap: Record<string, any> = {
    id: candidate.id ?? '',
    name: candidate.name ?? '',
    email: candidate.email ?? '',
    phone: candidate.phone ? `'${candidate.phone}` : '', // Prefix with ' to force text format in Excel
    location: candidate.location ?? '',
    appliedRole: candidate.appliedRole ?? '',
    degree: degreeValue, // MULTI-DEGREE FORMAT: "B.Tech - CS; M.Tech - DS; PhD - AI"
    college: collegeValue, // MULTI-COLLEGE FORMAT: "IIT Delhi; IIT Bombay; Stanford"
    graduationYear: graduationYearValue, // MULTI-YEAR FORMAT: "2021; 2023; Expected 2027"
    experienceYears: candidate.experienceYears != null ? candidate.experienceYears.toString() : '',
    Experience: candidate.experience ?? '',  // Full experience text
    skills: candidate.skills?.join(', ') ?? '',
    confidenceScore: '',
    reviewStatus: '',
    applicationStatus: '',
    sourceEmailId: sourceEmail?.fromEmail ?? candidate.sourceEmailId ?? '',
    receivedAt: candidate.receivedAt != null ? toExcelSerialDate(candidate.receivedAt) : '',
    updatedAt: candidate.updatedAt != null ? toExcelSerialDate(candidate.updatedAt) : '',
    resumeFileName: candidate.resumeFileName ?? '',
    resumeLink: resumeHyperlink,
    sourceEmailSubject: sourceEmail?.subject ?? '',
    sourceEmailReceivedAt: sourceEmail?.receivedAt != null ? toExcelSerialDate(sourceEmail.receivedAt) : '',
    extractionStatus: candidate.processingStatus ?? '',
  };

  const targetCols = tableCols && tableCols.length > 0 ? tableCols : CANDIDATE_TABLE_COLUMNS;
  const row = targetCols.map(colName => (fieldMap[colName] !== undefined ? fieldMap[colName] : ''));

  // Retrieve existing rows (limit 1000 for safety)
  const rowsRes = await fetch(`${base}/tables/CandidateTable/rows`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!rowsRes.ok) {
    const body = await rowsRes.text();
    throw new Error(`Fetch table rows failed: ${rowsRes.status} ${body}`);
  }
  const rowsData: any = await rowsRes.json();
  const existingRow = rowsData.value?.find((r: any) => r.values?.[0]?.[0] === candidate.id);

  if (existingRow) {
    // Preserve any existing non-empty values (e.g. manual Excel edits, concise Experience, etc.) if new value is empty
    if (Array.isArray(existingRow.values?.[0])) {
      const existingVals = existingRow.values[0];
      // Expand row array if table has additional columns (e.g. Experience, Reference Type) to avoid truncation
      while (row.length < existingVals.length) {
        row.push(existingVals[row.length]);
      }
      // Only preserve non-managed / custom columns (e.g. manual Experience notes, Reference Type, Referrer details)
      const managedFields = new Set([
        'id', 'name', 'email', 'phone', 'location', 'appliedRole',
        'degree', 'college', 'graduationYear', 'experienceYears', 'Experience',
        'skills', 'resumeFileName', 'resumeLink', 'sourceEmailId',
        'receivedAt', 'updatedAt', 'sourceEmailSubject', 'sourceEmailReceivedAt',
        'extractionStatus',
        'confidenceScore', 'reviewStatus'  // applicationStatus removed - manually maintained in Excel
      ]);
      for (let c = 0; c < row.length; c++) {
        const colName = targetCols[c];
        if (!managedFields.has(colName) && (row[c] === '' || row[c] == null) && existingVals[c] !== '' && existingVals[c] != null) {
          row[c] = existingVals[c];
        }
      }
    }

    // Update the row – using Graph table itemAt(index)
    const rowIndex = existingRow.index;
    const patchRes = await fetch(`${base}/tables/CandidateTable/rows/itemAt(index=${rowIndex})`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [row] }),
    });
    if (!patchRes.ok) {
      // Fallback try direct rows/${rowIndex}
      await fetch(`${base}/tables/CandidateTable/rows/${rowIndex}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [row] }),
      });
    }
    logger.info({ candidateId }, 'Updated existing Excel candidate row');
  } else {
    // Append new row
    const addRes = await fetch(`${base}/tables/CandidateTable/rows/add`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [row] }),
    });
    if (!addRes.ok) {
      const errBody = await addRes.text();
      throw new Error(`Add Excel row failed: ${addRes.status} ${errBody}`);
    }
    logger.info({ candidateId }, 'Inserted new Excel candidate row');
  }

  // READBACK VERIFICATION WITH RETRY: Fetch the row we just wrote and verify it matches
  // Use bounded retries to handle read-after-write consistency issues with Microsoft Graph
  const MAX_READBACK_RETRIES = 3;
  const READBACK_RETRY_DELAYS = [500, 1500, 3000]; // milliseconds
  
  let readbackSuccess = false;
  let lastReadbackError: string | null = null;

  for (let attempt = 0; attempt < MAX_READBACK_RETRIES; attempt++) {
    if (attempt > 0) {
      // Wait before retry
      await new Promise(resolve => setTimeout(resolve, READBACK_RETRY_DELAYS[attempt - 1]));
      logger.info({ candidateId, attempt }, 'Retrying readback verification...');
    }

    try {
      const verifyRes = await fetch(`${base}/tables/CandidateTable/rows`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      
      if (!verifyRes.ok) {
        lastReadbackError = `HTTP ${verifyRes.status}`;
        logger.warn({ candidateId, status: verifyRes.status, attempt }, 'Readback fetch failed');
        continue;
      }

      const verifyData: any = await verifyRes.json();
      const allRows = verifyData.value || [];
      
      // Find ALL rows with this candidateId (should be exactly one)
      const matchingRows = allRows.filter((r: any) => r.values?.[0]?.[0] === candidate.id);
      
      if (matchingRows.length === 0) {
        lastReadbackError = 'Row not found in Excel after write (possible eventual consistency delay)';
        logger.warn({ candidateId, attempt }, lastReadbackError);
        continue; // Retry
      }

      if (matchingRows.length > 1) {
        // CRITICAL: Duplicate candidateId rows detected
        logger.error(
          { candidateId, duplicateCount: matchingRows.length, rowIndexes: matchingRows.map((r: any) => r.index) },
          'DUPLICATE ROWS DETECTED: Multiple rows with same candidateId in Excel'
        );
        await prisma.excelSyncRun.create({
          data: {
            candidateId: candidate.id,
            status: 'failed',
            result: 'duplicate_rows',
            rows: matchingRows.length,
            message: `Duplicate candidateId detected: ${matchingRows.length} rows found for ${candidate.id}`,
          },
        });
        return false;
      }

      // Verify critical fields match
      const writtenRow = matchingRows[0];
      const [writtenId, writtenName, writtenEmail, writtenPhone] = writtenRow.values[0];
      
      // Normalize for comparison
      const normalizeEmail = (email: string | null | undefined): string => 
        (email || '').toLowerCase().trim();
      
      const normalizePhone = (phone: string | number | null | undefined): string => {
        if (phone === null || phone === undefined || phone === '') return '';
        // Convert to string, preserving leading zeros
        let phoneStr = String(phone).trim();
        // Remove leading quote (Excel text format marker)
        if (phoneStr.startsWith("'")) {
          phoneStr = phoneStr.substring(1);
        }
        // Remove common formatting characters for comparison
        return phoneStr.replace(/[\s\-\(\)\.]/g, '');
      };

      const idMatch = writtenId === candidate.id;
      const nameMatch = writtenName === (candidate.name || '');
      const emailMatch = normalizeEmail(writtenEmail) === normalizeEmail(candidate.email);
      const phoneMatch = normalizePhone(writtenPhone) === normalizePhone(candidate.phone);

      if (!idMatch) {
        lastReadbackError = `ID mismatch: expected "${candidate.id}", got "${writtenId}"`;
        logger.error({ candidateId, expected: candidate.id, actual: writtenId }, 'READBACK FAILED: ID mismatch');
        break; // Don't retry for ID mismatch - this is a critical error
      }

      if (!nameMatch) {
        lastReadbackError = `Name mismatch: expected "${candidate.name}", got "${writtenName}"`;
        logger.error({ candidateId, expected: candidate.name, actual: writtenName }, 'READBACK FAILED: Name mismatch');
        // Continue to check other fields
      }

      if (!emailMatch) {
        lastReadbackError = `Email mismatch: expected "${candidate.email}", got "${writtenEmail}"`;
        logger.error(
          { candidateId, expected: candidate.email, actual: writtenEmail },
          'READBACK FAILED: Email mismatch'
        );
        // Continue to check other fields
      }

      if (!phoneMatch) {
        lastReadbackError = `Phone mismatch: expected "${candidate.phone}", got "${writtenPhone}"`;
        logger.error(
          { 
            candidateId, 
            expected: candidate.phone, 
            actual: writtenPhone,
            normalizedExpected: normalizePhone(candidate.phone),
            normalizedActual: normalizePhone(writtenPhone)
          },
          'READBACK FAILED: Phone mismatch'
        );
        // Continue to check other fields
      }

      if (!nameMatch || !emailMatch || !phoneMatch) {
        // Data mismatch - this might be eventual consistency or actual corruption
        if (attempt < MAX_READBACK_RETRIES - 1) {
          logger.warn({ candidateId, attempt }, 'Data mismatch detected, will retry');
          continue; // Retry
        } else {
          // Final attempt failed
          logger.error({ candidateId }, 'READBACK FAILED after all retries: Data mismatch persists');
          break;
        }
      }

      // All verifications passed
      logger.info({ candidateId, attempt }, 'Readback verification PASSED: Excel data matches database');
      readbackSuccess = true;
      break;

    } catch (verifyError: any) {
      lastReadbackError = verifyError.message || String(verifyError);
      logger.warn({ candidateId, err: lastReadbackError, attempt }, 'Readback verification exception');
      if (attempt === MAX_READBACK_RETRIES - 1) {
        logger.error({ candidateId }, 'Readback verification failed after all retries due to exceptions');
      }
    }
  }

  if (!readbackSuccess) {
    // Readback verification failed after all retries
    await prisma.excelSyncRun.create({
      data: {
        candidateId: candidate.id,
        status: 'failed',
        result: 'verification_failed',
        rows: 0,
        message: `Readback verification failed: ${lastReadbackError || 'Unknown error'}`,
      },
    });
    return false;
  }

  // Ensure Excel display format dd-mm-yyyy hh:mm:ss AM/PM is applied to date columns
  if (process.env.NODE_ENV !== 'test') {
    await ensureDateColumnsFormatting(base, token);
  }

  // Record sync run for auditing
  await prisma.excelSyncRun.create({
    data: {
      id: randomUUID(),
      candidateId: candidate.id,
      status: 'success',
      result: 'success',
      rows: 1,
      message: existingRow ? 'updated' : 'inserted',
      updatedAt: new Date(),
    },
  });

  return true;
}

// Helper for dashboard status
export async function getExcelStatus() {
  const workbook = await prisma.excelWorkbook.findFirst();
  const [recentRuns, lastSuccess, failedJobsCount, totalCandidates, syncedCount] = await Promise.all([
    prisma.excelSyncRun.findMany({ orderBy: { createdAt: 'desc' }, take: 10 }),
    prisma.excelSyncRun.findFirst({ where: { result: 'success' }, orderBy: { createdAt: 'desc' } }),
    prisma.processingJob.count({ where: { type: 'excel_sync', status: 'failed' } }),
    prisma.candidate.count(),
    prisma.excelSyncRun.count({ where: { result: 'success' } }),
  ]);
  const pendingRows = Math.max(0, totalCandidates - syncedCount);
  let activeWorkbookName: string | null = null;
  if (workbook?.webUrl) {
    if (workbook.webUrl.includes('Candidate_Master_RealData') || workbook.driveItemId === '5082520FEDE864C4!s8dc280a78ce54f6b9ee4617268ede8bb') {
      activeWorkbookName = 'Candidate_Master_RealData.xlsx';
    } else {
      activeWorkbookName = 'Candidate_Master_Recovery_V2.xlsx';
    }
  }

  return {
    workbookName: activeWorkbookName,
    state: workbook ? 'connected' : 'not_connected',
    storageProvider: 'OneDrive',
    workbookUrl: workbook?.webUrl ?? null,
    lastSuccessfulSync: lastSuccess?.createdAt?.toISOString() ?? null,
    pendingRows,
    failedJobs: failedJobsCount,
    lastReconciliation: null,
    history: recentRuns.map((r) => ({
      id: r.id,
      at: r.createdAt.toISOString(),
      rows: r.rows,
      result: r.result as any,
      message: r.message,
    })),
  };
}

export type ExcelStatus = Awaited<ReturnType<typeof getExcelStatus>>;

