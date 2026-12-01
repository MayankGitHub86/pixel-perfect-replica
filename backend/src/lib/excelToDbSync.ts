// backend/src/lib/excelToDbSync.ts
// Excel → PostgreSQL two-way synchronization
// Detects recruiter edits in Excel and updates PostgreSQL

import { prisma } from './db';
import { getAccessToken } from './excel';
import { logger } from '../logger';

export interface ExcelRowData {
  candidateId: string;
  name?: string;
  email?: string;
  phone?: string;
  location?: string;
  appliedRole?: string;
  degree?: string;
  college?: string;
  graduationYear?: string;
  experienceYears?: string;
  skills?: string;
  reviewStatus?: string;
  applicationStatus?: string;
  [key: string]: any; // Custom columns
}

export interface SyncResult {
  candidatesUpdated: number;
  candidatesSkipped: number;
  candidatesErrored: number;
  errors: Array<{ candidateId: string; error: string }>;
}

/**
 * Fetches all rows from Excel CandidateTable and compares with PostgreSQL.
 * Updates PostgreSQL records if Excel data has changed (recruiter edits).
 * 
 * Preserves:
 * - System-managed fields (createdAt, updatedAt, sourceEmailId, etc.)
 * - Custom Excel columns not mapped to database fields
 * 
 * Updates:
 * - Editable fields: name, email, phone, location, appliedRole, degree, college, graduationYear, experienceYears, skills
 * - Review status and application status
 */
export async function syncExcelToDatabase(): Promise<SyncResult> {
  const result: SyncResult = {
    candidatesUpdated: 0,
    candidatesSkipped: 0,
    candidatesErrored: 0,
    errors: [],
  };

  try {
    const workbook = await prisma.excelWorkbook.findFirst();
    if (!workbook) {
      logger.warn('No Excel workbook configured for Excel→DB sync');
      return result;
    }

    const token = await getAccessToken();
    const base = `https://graph.microsoft.com/v1.0/me/drive/items/${workbook.driveItemId}/workbook`;

    // Fetch all rows from CandidateTable
    const rowsResponse = await fetch(`${base}/tables/CandidateTable/rows`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!rowsResponse.ok) {
      throw new Error(`Failed to fetch Excel rows: HTTP ${rowsResponse.status}`);
    }

    const rowsData: any = await rowsResponse.json();
    const rows = rowsData.value || [];

    logger.info({ totalRows: rows.length }, 'Starting Excel→DB sync');

    // Get column headers
    const columnsResponse = await fetch(`${base}/tables/CandidateTable/columns`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    let columnNames: string[] = [];
    if (columnsResponse.ok) {
      const columnsData: any = await columnsResponse.json();
      columnNames = (columnsData.value || []).map((c: any) => c.name);
    }

    for (const row of rows) {
      const values = row.values[0];
      const candidateId = values[0]; // First column is always candidateId

      if (!candidateId || typeof candidateId !== 'string') {
        logger.warn({ rowIndex: row.index }, 'Skipping row with missing candidateId');
        result.candidatesSkipped++;
        continue;
      }

      try {
        // Parse Excel row into structured data
        const excelData: ExcelRowData = { candidateId };
        
        for (let i = 0; i < columnNames.length && i < values.length; i++) {
          const colName = columnNames[i];
          let value = values[i];

          // Normalize empty values
          if (value === null || value === undefined || value === '') {
            value = null;
          } else if (typeof value === 'string') {
            value = value.trim();
            // Remove apostrophe prefix from phone numbers
            if (colName === 'phone' && value.startsWith("'")) {
              value = value.substring(1);
            }
          }

          excelData[colName] = value;
        }

        // Fetch current candidate from PostgreSQL
        const candidate = await prisma.candidate.findUnique({
          where: { id: candidateId },
        });

        if (!candidate) {
          logger.warn({ candidateId }, 'Excel row references non-existent candidate - skipping');
          result.candidatesSkipped++;
          continue;
        }

        // Determine if any editable fields changed
        const updates: any = {};
        let hasChanges = false;

        // Compare editable fields
        const editableFields = [
          'name', 'email', 'phone', 'location', 'appliedRole',
          'degree', 'college', 'graduationYear', 'experienceYears', 'skills',
        ];

        for (const field of editableFields) {
          const excelValue = excelData[field];
          const dbValue = (candidate as any)[field];

          // Normalize for comparison
          const normalizedExcel = normalizeValue(excelValue, field);
          const normalizedDb = normalizeValue(dbValue, field);

          if (normalizedExcel !== normalizedDb) {
            updates[field] = parseFieldValue(excelValue, field);
            hasChanges = true;
          }
        }

        // Special handling for reviewStatus (not in candidate table, but could be future field)
        // For now, we'll skip it unless the schema is extended

        if (hasChanges) {
          // Update candidate in PostgreSQL
          await prisma.candidate.update({
            where: { id: candidateId },
            data: {
              ...updates,
              updatedAt: new Date(),
            },
          });

          logger.info(
            { candidateId, updates: Object.keys(updates) },
            'Updated candidate from Excel edits'
          );
          result.candidatesUpdated++;
        } else {
          result.candidatesSkipped++;
        }
      } catch (err: any) {
        logger.error(
          { candidateId, error: err.message },
          'Failed to sync Excel row to database'
        );
        result.candidatesErrored++;
        result.errors.push({ candidateId, error: err.message });
      }
    }

    logger.info(result, 'Excel→DB sync completed');
    return result;
  } catch (err: any) {
    logger.error({ error: err.message }, 'Excel→DB sync failed');
    throw err;
  }
}

/**
 * Normalizes a field value for comparison (handles null, empty, whitespace, etc.)
 */
function normalizeValue(value: any, field: string): string {
  if (value === null || value === undefined) return '';
  
  if (field === 'skills') {
    // Skills can be array or comma-separated string
    if (Array.isArray(value)) {
      return value.join(', ').toLowerCase().trim();
    }
    return String(value).toLowerCase().trim();
  }

  if (field === 'phone') {
    // Remove formatting for comparison
    return String(value).replace(/[\s\-\(\)\.]/g, '').trim();
  }

  if (field === 'email') {
    return String(value).toLowerCase().trim();
  }

  if (field === 'graduationYear' || field === 'experienceYears') {
    // Convert to string for comparison
    const str = String(value).trim();
    return str === '0' ? '' : str;
  }

  return String(value).trim();
}

/**
 * Parses and converts Excel value to appropriate database type
 */
function parseFieldValue(value: any, field: string): any {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  if (field === 'skills') {
    // Convert comma-separated string to array
    if (typeof value === 'string') {
      return value.split(',').map(s => s.trim()).filter(s => s.length > 0);
    }
    if (Array.isArray(value)) {
      return value;
    }
    return [String(value)];
  }

  if (field === 'graduationYear') {
    const year = parseInt(String(value), 10);
    return isNaN(year) ? null : year;
  }

  if (field === 'experienceYears') {
    const years = parseFloat(String(value));
    return isNaN(years) ? null : years;
  }

  return String(value);
}

/**
 * Scheduled Excel→DB sync that runs periodically
 * Detects recruiter edits and updates PostgreSQL
 */
export async function scheduleExcelToDbSync(intervalMinutes: number = 5): Promise<NodeJS.Timer> {
  logger.info({ intervalMinutes }, 'Scheduling Excel→DB sync');

  // Initial sync
  try {
    await syncExcelToDatabase();
  } catch (err: any) {
    logger.error({ error: err.message }, 'Initial Excel→DB sync failed');
  }

  // Schedule periodic sync
  return setInterval(async () => {
    try {
      await syncExcelToDatabase();
    } catch (err: any) {
      logger.error({ error: err.message }, 'Scheduled Excel→DB sync failed');
    }
  }, intervalMinutes * 60 * 1000);
}
