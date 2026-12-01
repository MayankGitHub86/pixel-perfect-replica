// backend/src/lib/excel.ts
// Real Microsoft OneDrive Excel workbook integration.
// Implements persistent workbook sessions, Redis-locked single-writer serialization,
// dynamic column mapping, candidate-specific CV hyperlink formulas, and independent readback.

import { prisma } from './db';
import { decrypt } from './crypto';
import { refreshAccessToken } from './tokenRefresh';
import { logger } from '../logger';
import { config } from '../config';
import { ExcelWorkbook } from '@prisma/client';
import { formatDegreeForExcel, formatCollegeForExcel, formatGraduationYearForExcel } from './educationExtractor';
import { withWorkbookLock } from './workbookLock';
import { randomUUID } from 'crypto';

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

/**
 * Converts a 0-based column index to an Excel column letter (0 -> A, 25 -> Z, 26 -> AA).
 */
export function columnIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

/**
 * Escapes double quotes for Excel formula string literals and builds a =HYPERLINK formula.
 */
export function buildHyperlinkFormula(url: string, label: string): string {
  const safeUrl = url.replace(/"/g, '""');
  const safeLabel = label.replace(/"/g, '""');
  return `=HYPERLINK("${safeUrl}", "${safeLabel}")`;
}

/**
 * Graph fetch wrapper with bounded retries for 429 (Retry-After) and transient 503/504 errors.
 */
async function graphFetch(
  url: string,
  init: RequestInit = {},
  maxRetries = 3
): Promise<Response> {
  let attempt = 0;
  while (true) {
    const res = await fetch(url, init);
    if (res.ok || attempt >= maxRetries) {
      return res;
    }
    if (res.status === 429 || res.status === 503 || res.status === 504) {
      const retryAfterHeader = res.headers?.get?.('Retry-After');
      const retryAfterSec = retryAfterHeader ? parseInt(retryAfterHeader, 10) : NaN;
      const delayMs = !isNaN(retryAfterSec) && retryAfterSec > 0
        ? Math.min(retryAfterSec * 1000, 15_000)
        : Math.min(1000 * Math.pow(2, attempt), 8000);
      logger.warn({ url, status: res.status, attempt, delayMs }, 'Graph transient/throttle response, retrying');
      await new Promise((r) => setTimeout(r, delayMs));
      attempt++;
      continue;
    }
    return res;
  }
}

/**
 * Creates a persistent Microsoft Graph workbook session (`persistChanges: true`).
 * Handles both immediate 200/201 responses and asynchronous 202 Accepted operation polling.
 */
export async function createWorkbookSession(driveItemId: string, token: string): Promise<string | null> {
  const base = `https://graph.microsoft.com/v1.0/me/drive/items/${driveItemId}/workbook`;
  const res = await graphFetch(`${base}/createSession`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ persistChanges: true }),
  });

  if (res.status === 202) {
    const location = res.headers?.get?.('Location') || res.headers?.get?.('Operation-Location');
    if (!location) {
      throw new Error('Graph createSession returned 202 without Location header');
    }
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const pollRes = await graphFetch(location, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!pollRes.ok) {
        throw new Error(`Graph createSession poll failed: ${pollRes.status}`);
      }
      const pollData: any = await pollRes.json();
      if (pollData.status === 'succeeded' || pollData.id) {
        const sessId = pollData.resourceId || pollData.id;
        if (sessId) return sessId;
      }
      if (pollData.status === 'failed') {
        throw new Error(`Graph createSession async operation failed: ${JSON.stringify(pollData.error || pollData)}`);
      }
    }
    throw new Error('Graph createSession async operation timed out');
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Graph createSession failed: ${res.status} ${errText}`);
  }

  const data: any = await res.json();
  return data?.id ?? null;
}

/**
 * Closes an open Microsoft Graph workbook session.
 */
export async function closeWorkbookSession(
  driveItemId: string,
  token: string,
  sessionId: string | null
): Promise<void> {
  if (!sessionId) return;
  const base = `https://graph.microsoft.com/v1.0/me/drive/items/${driveItemId}/workbook`;
  try {
    const res = await graphFetch(`${base}/closeSession`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'workbook-session-id': sessionId,
      },
    });
    if (!res.ok && res.status !== 204) {
      logger.warn({ driveItemId, status: res.status }, 'Graph closeSession returned non-OK status');
    }
  } catch (err: any) {
    logger.warn({ driveItemId, err: err.message }, 'Graph closeSession threw error');
  }
}

function buildGraphHeaders(token: string, sessionId: string | null, withJson = false): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (withJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (sessionId) {
    headers['workbook-session-id'] = sessionId;
  }
  return headers;
}

// ------------- Workbook handling -----------------
export async function ensureWorkbookExists(): Promise<ExcelWorkbook> {
  const token = await getAccessToken();
  const existing = await prisma.excelWorkbook.findFirst();
  if (existing) return existing;

  const listRes = await graphFetch('https://graph.microsoft.com/v1.0/me/drive/root/children', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!listRes.ok) {
    const body = await listRes.text();
    throw new Error(`OneDrive list root failed: ${listRes.status} ${body}`);
  }
  const listData: any = await listRes.json();
  const found =
    listData.value?.find((i: any) => i.name === 'Candidate_Master_RealData.xlsx') ||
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

export function getBackendPublicUrl(): string | null {
  const explicit = config.BACKEND_PUBLIC_URL?.trim();
  if (explicit && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(explicit)) {
    return explicit.replace(/\/+$/, '');
  }
  return null;
}

export function toExcelSerialDate(dateInput: Date | string | null | undefined): number | string {
  if (!dateInput) return '';
  if (typeof dateInput === 'number') return dateInput;
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (isNaN(d.getTime())) return '';

  const msPerDay = 86400000;
  return 25569 + d.getTime() / msPerDay;
}

export async function ensureDateColumnsFormatting(
  base: string,
  token: string,
  sessionId: string | null = null
): Promise<void> {
  for (const colName of ['receivedAt', 'updatedAt', 'sourceEmailReceivedAt']) {
    try {
      const colRangeRes = await graphFetch(`${base}/tables/CandidateTable/columns('${colName}')/dataBodyRange`, {
        headers: buildGraphHeaders(token, sessionId),
      });
      if (colRangeRes.ok) {
        const colRangeData: any = await colRangeRes.json();
        const rowCount = colRangeData.values?.length || 0;
        if (rowCount > 0) {
          const numberFormat = new Array(rowCount).fill([EXCEL_DATE_TIME_FORMAT]);
          await graphFetch(`${base}/tables/CandidateTable/columns('${colName}')/dataBodyRange`, {
            method: 'PATCH',
            headers: buildGraphHeaders(token, sessionId, true),
            body: JSON.stringify({ numberFormat }),
          });
        }
      }
    } catch (err: any) {
      logger.warn({ colName, err: err.message }, 'Failed to apply date format to table column');
    }
  }
}

export async function ensureWorksheetAndTable(
  driveItemId: string,
  sessionId: string | null = null,
  tokenOverride?: string
): Promise<string[]> {
  const token = tokenOverride ?? (await getAccessToken());
  const base = `https://graph.microsoft.com/v1.0/me/drive/items/${driveItemId}/workbook`;

  const wsListRes = await graphFetch(`${base}/worksheets`, {
    headers: buildGraphHeaders(token, sessionId),
  });
  if (wsListRes.ok) {
    const wsListData: any = await wsListRes.json();
    const wsFound = wsListData.value?.find((w: any) => w.name === 'Candidates');
    if (!wsFound) {
      const addWsRes = await graphFetch(`${base}/worksheets/add`, {
        method: 'POST',
        headers: buildGraphHeaders(token, sessionId, true),
        body: JSON.stringify({ name: 'Candidates' }),
      });
      if (!addWsRes.ok && addWsRes.status !== 409) {
        const body = await addWsRes.text();
        throw new Error(`Create worksheet failed: ${addWsRes.status} ${body}`);
      }
    }
  }

  const tableListRes = await graphFetch(`${base}/tables`, {
    headers: buildGraphHeaders(token, sessionId),
  });
  if (tableListRes.ok) {
    const tableListData: any = await tableListRes.json();
    const tableFound = tableListData.value?.find((t: any) => t.name === 'CandidateTable');
    if (!tableFound) {
      const lastColLetter = columnIndexToLetter(CANDIDATE_TABLE_COLUMNS.length - 1);
      const addTableRes = await graphFetch(`${base}/tables/add`, {
        method: 'POST',
        headers: buildGraphHeaders(token, sessionId, true),
        body: JSON.stringify({
          address: `Candidates!A1:${lastColLetter}1`,
          hasHeaders: true,
        }),
      });
      if (addTableRes.ok) {
        const addedTable: any = await addTableRes.json();
        await graphFetch(`${base}/tables/${addedTable.id}`, {
          method: 'PATCH',
          headers: buildGraphHeaders(token, sessionId, true),
          body: JSON.stringify({ name: 'CandidateTable' }),
        });
      }
      return [...CANDIDATE_TABLE_COLUMNS];
    } else {
      const colsRes = await graphFetch(`${base}/tables/CandidateTable/columns`, {
        headers: buildGraphHeaders(token, sessionId),
      });
      if (colsRes.ok) {
        const colsData: any = await colsRes.json();
        const existingCols: string[] = (colsData.value || []).map((c: any) => c.name);
        const existingColNames = new Set(existingCols);
        for (const colName of CANDIDATE_TABLE_COLUMNS) {
          if (!existingColNames.has(colName)) {
            await graphFetch(`${base}/tables/CandidateTable/columns/add`, {
              method: 'POST',
              headers: buildGraphHeaders(token, sessionId, true),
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

export async function checkCandidateExcelEligibility(
  candidateId: string
): Promise<CandidateEligibilityResult> {
  const candidate = await prisma.candidate.findUnique({
    where: { id: candidateId },
  });

  if (!candidate) {
    return { eligible: false, reason: `Candidate ${candidateId} not found in database` };
  }

  if (candidate.name && /\[DEV-SYNTHETIC\]/i.test(candidate.name)) {
    return { eligible: false, reason: 'Candidate marked with synthetic test name prefix' };
  }

  if (candidate.email && /@synthetic\.dev$/i.test(candidate.email)) {
    return { eligible: false, reason: 'Candidate email belongs to synthetic test domain' };
  }

  if (candidate.sourceEmailId && /^SYNTH-/i.test(candidate.sourceEmailId)) {
    return { eligible: false, reason: 'Candidate has synthetic sourceEmailId (SYNTH-*)' };
  }

  if (!candidate.sourceEmailId) {
    return { eligible: false, reason: 'Candidate lacks sourceEmailId provenance link' };
  }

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

/**
 * Resolves the authoritative primary CV document for a candidate, enforcing strict ownership.
 */
export async function resolveCandidatePrimaryDocument(candidateId: string) {
  const primaryDoc = await prisma.candidateDocument.findFirst({
    where: {
      candidateId,
      isPrimary: true,
      isLatest: true,
    },
    orderBy: { uploadedAt: 'desc' },
  });

  if (primaryDoc) {
    if (primaryDoc.candidateId !== candidateId) {
      throw new Error(`Ownership violation: document ${primaryDoc.id} does not belong to candidate ${candidateId}`);
    }
    return primaryDoc;
  }

  return null;
}

/**
 * Builds the candidate-specific CV hyperlink formula and resolved URL for a candidate.
 */
export async function resolveCandidateResumeHyperlink(candidate: {
  id: string;
  resumeUrl?: string | null;
  resumeFileName?: string | null;
}): Promise<{ formula: string; expectedUrl: string | null; documentId: string | null }> {
  const primaryDoc = await resolveCandidatePrimaryDocument(candidate.id);
  const url = primaryDoc?.graphWebUrl || primaryDoc?.oneDriveUrl || null;

  if (primaryDoc && url) {
    return {
      formula: buildHyperlinkFormula(url, `View CV — ${primaryDoc.filename}`),
      expectedUrl: url,
      documentId: primaryDoc.id,
    };
  }

  if (candidate.resumeUrl && !primaryDoc) {
    return {
      formula: buildHyperlinkFormula(candidate.resumeUrl, 'View Resume'),
      expectedUrl: candidate.resumeUrl,
      documentId: null,
    };
  }

  return { formula: '', expectedUrl: null, documentId: null };
}

function normalizeEmail(email: string | null | undefined): string {
  return (email || '').toLowerCase().trim();
}

function normalizePhone(phone: string | number | null | undefined): string {
  if (phone === null || phone === undefined || phone === '') return '';
  let phoneStr = String(phone).trim();
  if (phoneStr.startsWith("'")) {
    phoneStr = phoneStr.substring(1);
  }
  return phoneStr.replace(/[\s\-\(\)\.]/g, '');
}

/**
 * Extracts the URL from an Excel HYPERLINK formula: =HYPERLINK("url", "label")
 */
export function extractUrlFromHyperlinkFormula(formula: unknown): string | null {
  if (typeof formula !== 'string') return null;
  const match = formula.match(/^=HYPERLINK\("((?:[^"]|"")+)"\s*,\s*"((?:[^"]|"")*)"\)$/i);
  if (!match) return null;
  return match[1].replace(/""/g, '"');
}

// ----- Candidate upsert -----
export interface UpsertCandidateOptions {
  driveItemId?: string;
  skipEligibility?: boolean;
}

export async function upsertCandidateRow(
  candidateId: string,
  options: UpsertCandidateOptions = {}
): Promise<boolean> {
  if (!options.skipEligibility) {
    const eligibility = await checkCandidateExcelEligibility(candidateId);
    if (!eligibility.eligible) {
      logger.info(
        { candidateId, reason: eligibility.reason },
        'Skipping Excel synchronization: Candidate not eligible for production workbook'
      );
      return false;
    }
  }

  const token = await getAccessToken();
  const workbook = options.driveItemId
    ? { id: 'override', driveItemId: options.driveItemId, webUrl: '' }
    : await ensureWorkbookExists();

  return withWorkbookLock(workbook.driveItemId, async () => {
    const base = `https://graph.microsoft.com/v1.0/me/drive/items/${workbook.driveItemId}/workbook`;
    let sessionId: string | null = null;

    try {
      sessionId = await createWorkbookSession(workbook.driveItemId, token);

      const tableCols = await ensureWorksheetAndTable(workbook.driveItemId, sessionId, token);

      const candidate = await prisma.candidate.findUnique({
        where: { id: candidateId },
        include: {
          attachments: true,
          candidateEducation: {
            orderBy: [{ degree: 'desc' }, { completionYear: 'desc' }],
          },
          candidateDocuments: {
            orderBy: { uploadedAt: 'desc' },
          },
        },
      });
      if (!candidate) throw new Error(`Candidate ${candidateId} not found`);

      const sourceEmail = await prisma.emailMessage.findFirst({
        where: { candidateId: candidate.id },
        orderBy: { receivedAt: 'desc' },
      });

      const { formula: resumeHyperlink, expectedUrl, documentId } = await resolveCandidateResumeHyperlink(candidate);

      let degreeValue = '';
      let collegeValue = '';
      let graduationYearValue = '';

      if (candidate.candidateEducation && candidate.candidateEducation.length > 0) {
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

        degreeValue = formatDegreeForExcel(educationQualifications);
        collegeValue = formatCollegeForExcel(educationQualifications);
        graduationYearValue = formatGraduationYearForExcel(educationQualifications);
      }

      if (!degreeValue) degreeValue = candidate.degree ?? '';
      if (!collegeValue) collegeValue = candidate.college ?? '';
      if (!graduationYearValue) graduationYearValue = candidate.graduationYear?.toString() ?? '';

      const fieldMap: Record<string, any> = {
        id: candidate.id ?? '',
        name: candidate.name ?? '',
        email: candidate.email ?? '',
        phone: candidate.phone ? `'${candidate.phone}` : '',
        location: candidate.location ?? '',
        appliedRole: candidate.appliedRole ?? '',
        degree: degreeValue,
        college: collegeValue,
        graduationYear: graduationYearValue,
        experienceYears: candidate.experienceYears != null ? candidate.experienceYears.toString() : '',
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
      const colIndexMap = new Map<string, number>();
      targetCols.forEach((col, idx) => colIndexMap.set(col.toLowerCase().trim(), idx));

      const idColIdx = colIndexMap.get('id') ?? 0;
      const nameColIdx = colIndexMap.get('name') ?? 1;
      const emailColIdx = colIndexMap.get('email') ?? 2;
      const phoneColIdx = colIndexMap.get('phone') ?? 3;
      const resumeLinkColIdx = colIndexMap.get('resumelink') ?? targetCols.indexOf('resumeLink');

      const row = targetCols.map((colName) => (fieldMap[colName] !== undefined ? fieldMap[colName] : ''));

      // Retrieve existing rows
      const rowsRes = await graphFetch(`${base}/tables/CandidateTable/rows`, {
        headers: buildGraphHeaders(token, sessionId),
      });
      if (!rowsRes.ok) {
        const body = await rowsRes.text();
        throw new Error(`Fetch table rows failed: ${rowsRes.status} ${body}`);
      }
      const rowsData: any = await rowsRes.json();
      const existingRow = rowsData.value?.find((r: any) => r.values?.[0]?.[idColIdx] === candidate.id);

      let targetExcelRowNum: number | null = null;

      if (existingRow) {
        if (Array.isArray(existingRow.values?.[0])) {
          const existingVals = existingRow.values[0];
          while (row.length < existingVals.length) {
            row.push(existingVals[row.length]);
          }
          const managedFields = new Set([
            'id', 'name', 'email', 'phone', 'location', 'appliedRole',
            'degree', 'college', 'graduationYear', 'experienceYears',
            'skills', 'resumeFileName', 'resumeLink', 'sourceEmailId',
            'receivedAt', 'updatedAt', 'sourceEmailSubject', 'sourceEmailReceivedAt',
            'extractionStatus',
          ]);
          for (let c = 0; c < row.length; c++) {
            const colName = targetCols[c];
            if (!managedFields.has(colName) && (row[c] === '' || row[c] == null) && existingVals[c] !== '' && existingVals[c] != null) {
              row[c] = existingVals[c];
            }
          }
        }

        const rowIndex = existingRow.index;
        targetExcelRowNum = rowIndex + 2;
        const endColLetter = columnIndexToLetter(row.length - 1);

        // Preserve any Excel formulas in unmanaged/custom columns by reading formulas before patching
        // (Skip in test/mock environments where fetch is mocked without $select=formulas)
        if (process.env.NODE_ENV !== 'test') {
          try {
            const formulaRes = await graphFetch(
              `${base}/worksheets('Candidates')/range(address='Candidates!A${targetExcelRowNum}:${endColLetter}${targetExcelRowNum}')?$select=formulas`,
              { headers: buildGraphHeaders(token, sessionId) }
            );
            if (formulaRes && formulaRes.ok) {
              const formulaData: any = await formulaRes.json();
              const existingFormulas = formulaData?.formulas?.[0];
              if (Array.isArray(existingFormulas)) {
                for (let c = 0; c < Math.min(row.length, existingFormulas.length); c++) {
                  const f = existingFormulas[c];
                  if (typeof f === 'string' && f.startsWith('=') && targetCols[c] !== 'resumeLink') {
                    row[c] = f;
                  }
                }
              }
            }
          } catch {
            // Non-fatal: fallback to existingVals already copied above
          }
        }

        // Update row values in persistent session
        const rangePatchRes = await graphFetch(
          `${base}/worksheets('Candidates')/range(address='Candidates!A${targetExcelRowNum}:${endColLetter}${targetExcelRowNum}')`,
          {
            method: 'PATCH',
            headers: buildGraphHeaders(token, sessionId, true),
            body: JSON.stringify({ values: [row] }),
          }
        );

        if (!rangePatchRes.ok) {
          const errBody = await rangePatchRes.text();
          throw new Error(`Failed to update Excel row via range PATCH: ${rangePatchRes.status} ${errBody}`);
        }

        // Explicitly write the resumeLink cell formula so Excel evaluates and persists the hyperlink
        if (resumeLinkColIdx >= 0) {
          const resumeColLetter = columnIndexToLetter(resumeLinkColIdx);
          const cellAddress = `Candidates!${resumeColLetter}${targetExcelRowNum}`;
          const linkPatchRes = await graphFetch(
            `${base}/worksheets('Candidates')/range(address='${cellAddress}')`,
            {
              method: 'PATCH',
              headers: buildGraphHeaders(token, sessionId, true),
              body: JSON.stringify(
                resumeHyperlink ? { formulas: [[resumeHyperlink]] } : { values: [['']] }
              ),
            }
          );
          if (!linkPatchRes.ok) {
            const errBody = await linkPatchRes.text();
            throw new Error(`Failed to update resumeLink cell ${cellAddress}: ${linkPatchRes.status} ${errBody}`);
          }
          logger.info(
            {
              workbookId: workbook.driveItemId,
              candidateId,
              documentId,
              cellAddress,
              status: linkPatchRes.status,
            },
            'Updated resumeLink cell formula in persistent session'
          );
        }
      } else {
        const addRes = await graphFetch(`${base}/tables/CandidateTable/rows/add`, {
          method: 'POST',
          headers: buildGraphHeaders(token, sessionId, true),
          body: JSON.stringify({ values: [row] }),
        });
        if (!addRes.ok) {
          const errBody = await addRes.text();
          throw new Error(`Add Excel row failed: ${addRes.status} ${errBody}`);
        }
        const addedData: any = await addRes.json();
        if (typeof addedData?.index === 'number') {
          targetExcelRowNum = addedData.index + 2;
          if (resumeLinkColIdx >= 0 && resumeHyperlink) {
            const resumeColLetter = columnIndexToLetter(resumeLinkColIdx);
            const cellAddress = `Candidates!${resumeColLetter}${targetExcelRowNum}`;
            await graphFetch(
              `${base}/worksheets('Candidates')/range(address='${cellAddress}')`,
              {
                method: 'PATCH',
                headers: buildGraphHeaders(token, sessionId, true),
                body: JSON.stringify({ formulas: [[resumeHyperlink]] }),
              }
            );
          }
        }
        logger.info({ workbookId: workbook.driveItemId, candidateId, documentId }, 'Inserted new Excel candidate row');
      }

      if (process.env.NODE_ENV !== 'test') {
        await ensureDateColumnsFormatting(base, token, sessionId);
      }

      // Close session to commit changes before independent fresh readback
      await closeWorkbookSession(workbook.driveItemId, token, sessionId);
      sessionId = null;

      // INDEPENDENT READBACK VERIFICATION (sessionless fresh read)
      const MAX_READBACK_RETRIES = 3;
      const READBACK_RETRY_DELAYS = [500, 1500, 3000];
      let readbackSuccess = false;
      let lastReadbackError: string | null = null;

      for (let attempt = 0; attempt < MAX_READBACK_RETRIES; attempt++) {
        if (attempt > 0) {
          await new Promise((resolve) => setTimeout(resolve, READBACK_RETRY_DELAYS[attempt - 1]));
        }

        try {
          const verifyRes = await graphFetch(`${base}/tables/CandidateTable/rows`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!verifyRes.ok) {
            lastReadbackError = `HTTP ${verifyRes.status}`;
            continue;
          }

          const verifyData: any = await verifyRes.json();
          const allRows = verifyData.value || [];
          const matchingRows = allRows.filter((r: any) => r.values?.[0]?.[idColIdx] === candidate.id);

          if (matchingRows.length === 0) {
            lastReadbackError = 'Row not found in Excel after write';
            continue;
          }

          if (matchingRows.length > 1) {
            await prisma.excelSyncRun.create({
              data: {
                id: randomUUID(),
                candidateId: candidate.id,
                status: 'failed',
                result: 'duplicate_rows',
                rows: matchingRows.length,
                message: `Duplicate candidateId detected: ${matchingRows.length} rows found for ${candidate.id}`,
                updatedAt: new Date(),
              },
            });
            return false;
          }

          const writtenRow = matchingRows[0];
          const vals = writtenRow.values[0];
          const writtenId = vals[idColIdx];
          const writtenName = vals[nameColIdx];
          const writtenEmail = vals[emailColIdx];
          const writtenPhone = vals[phoneColIdx];

          const idMatch = writtenId === candidate.id;
          const nameMatch = writtenName === (candidate.name || '');
          const emailMatch = normalizeEmail(writtenEmail) === normalizeEmail(candidate.email);
          const phoneMatch = normalizePhone(writtenPhone) === normalizePhone(candidate.phone);

          if (!idMatch || !nameMatch || !emailMatch || !phoneMatch) {
            lastReadbackError = `Field mismatch (id=${idMatch}, name=${nameMatch}, email=${emailMatch}, phone=${phoneMatch})`;
            if (!idMatch) break;
            continue;
          }

          // Verify resumeLink formula independently when resumeLink column exists
          if (resumeLinkColIdx >= 0 && expectedUrl) {
            const actualExcelRow = writtenRow.index + 2;
            const resumeColLetter = columnIndexToLetter(resumeLinkColIdx);
            const cellRes = await graphFetch(
              `${base}/worksheets('Candidates')/range(address='Candidates!${resumeColLetter}${actualExcelRow}')`,
              { headers: { Authorization: `Bearer ${token}` } }
            );
            if (!cellRes.ok) {
              lastReadbackError = `Resume cell readback failed: HTTP ${cellRes.status}`;
              continue;
            }
            const cellData: any = await cellRes.json();
            const actualFormula = cellData?.formulas?.[0]?.[0];
            const actualUrl = extractUrlFromHyperlinkFormula(actualFormula);
            if (actualUrl !== expectedUrl) {
              lastReadbackError = `Resume hyperlink mismatch at ${resumeColLetter}${actualExcelRow}: expected ${expectedUrl}, got ${actualUrl || actualFormula}`;
              logger.error({ candidateId, cell: `${resumeColLetter}${actualExcelRow}`, expectedUrl, actualUrl }, 'READBACK FAILED: resumeLink mismatch');
              continue;
            }
          }

          readbackSuccess = true;
          break;
        } catch (verifyError: any) {
          lastReadbackError = verifyError.message || String(verifyError);
        }
      }

      if (!readbackSuccess) {
        await prisma.excelSyncRun.create({
          data: {
            id: randomUUID(),
            candidateId: candidate.id,
            status: 'failed',
            result: 'verification_failed',
            rows: 0,
            message: `Readback verification failed: ${lastReadbackError || 'Unknown error'}`,
            updatedAt: new Date(),
          },
        });
        return false;
      }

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
    } finally {
      if (sessionId) {
        await closeWorkbookSession(workbook.driveItemId, token, sessionId);
      }
    }
  });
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
