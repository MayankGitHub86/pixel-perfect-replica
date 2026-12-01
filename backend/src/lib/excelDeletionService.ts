import { randomUUID } from 'crypto';
import { prisma } from './db';
import { logger } from '../logger';
import { ensureWorkbookExists, getAccessToken } from './excel';

export interface RowSnapshotData {
  candidateId: string;
  candidateNumber: string | null;
  candidateName: string | null;
  email: string | null;
  phone: string | null;
  appliedRole: string | null;
  sourceEmailId: string | null;
  receivedAt: string | null;
  rawValues: any[];
}

export interface InspectionResult {
  ok: boolean;
  httpStatus: number;
  driveItemId: string;
  worksheetName: string;
  tableName: string;
  totalExcelRows: number;
  currentUuids: string[];
  isInitialBaseline: boolean;
  baselineTimestamp: string;
  newlyDetectedRemovals: Array<{
    candidateId: string;
    candidateName: string | null;
    candidateNumber: string | null;
    lastSeenAt: string;
    detectedAt: string;
  }>;
  activeRemovalsCount: number;
  warnings: string[];
}

/**
 * Safely inspects the OneDrive workbook through Microsoft Graph and tracks row removals.
 *
 * Safety rules:
 * - Never modifies or deletes PostgreSQL candidate/application records.
 * - Never modifies the Excel workbook.
 * - Never infers deletion if Graph API fails, tables/worksheets are missing, or response is partial.
 * - Idempotent: repeated inspection will never create duplicate removal events for the same candidate.
 */
export async function inspectAndTrackDeletions(): Promise<InspectionResult> {
  const token = await getAccessToken();
  const workbook = await ensureWorkbookExists();
  const driveItemId = workbook.driveItemId;
  const base = `https://graph.microsoft.com/v1.0/me/drive/items/${driveItemId}/workbook`;

  // 1. Verify DriveItem existence
  const itemRes = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${driveItemId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!itemRes.ok) {
    const errText = await itemRes.text();
    logger.error({ status: itemRes.status, body: errText }, 'Graph DriveItem verification failed');
    throw new Error(`Graph DriveItem verification failed with status ${itemRes.status}: ${errText.slice(0, 200)}`);
  }

  // 2. Verify worksheet "Candidates" exists and is valid
  const wsRes = await fetch(`${base}/worksheets`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!wsRes.ok) {
    const errText = await wsRes.text();
    logger.error({ status: wsRes.status, body: errText }, 'Graph worksheets fetch failed');
    throw new Error(`Graph worksheets fetch failed with status ${wsRes.status}: ${errText.slice(0, 200)}`);
  }
  const wsData: any = await wsRes.json();
  const candidatesWs = (wsData.value || []).find((w: any) => w.name === 'Candidates');
  if (!candidatesWs) {
    throw new Error('Worksheet "Candidates" not found in workbook. Inspection aborted; no deletion records created.');
  }

  // 3. Verify table "CandidateTable" exists
  const tblRes = await fetch(`${base}/tables`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!tblRes.ok) {
    const errText = await tblRes.text();
    logger.error({ status: tblRes.status, body: errText }, 'Graph tables fetch failed');
    throw new Error(`Graph tables fetch failed with status ${tblRes.status}: ${errText.slice(0, 200)}`);
  }
  const tblData: any = await tblRes.json();
  const candidateTable = (tblData.value || []).find((t: any) => t.name === 'CandidateTable');
  if (!candidateTable) {
    throw new Error('Table "CandidateTable" not found in workbook. Inspection aborted; no deletion records created.');
  }

  // 4. Fetch table columns to build dynamic column map
  const colRes = await fetch(`${base}/tables/CandidateTable/columns`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!colRes.ok) {
    const errText = await colRes.text();
    logger.error({ status: colRes.status, body: errText }, 'Graph table columns fetch failed');
    throw new Error(`Graph table columns fetch failed with status ${colRes.status}: ${errText.slice(0, 200)}`);
  }
  const colData: any = await colRes.json();
  const columns: Array<{ name: string; index: number }> = colData.value || [];
  const colMap = new Map<string, number>();
  columns.forEach((c) => colMap.set(c.name.toLowerCase().trim(), c.index));

  const idColIdx = colMap.get('id');
  if (idColIdx === undefined) {
    throw new Error('Column "id" (Candidate UUID) not found in CandidateTable. Row identity matching stopped.');
  }

  const nameColIdx = colMap.get('name');
  const numberColIdx = colMap.get('candidatenumber') ?? colMap.get('candidate number') ?? colMap.get('displayid');
  const emailColIdx = colMap.get('email');
  const phoneColIdx = colMap.get('phone');
  const roleColIdx = colMap.get('appliedrole') ?? colMap.get('role');
  const sourceEmailColIdx = colMap.get('sourceemailid');
  const receivedAtColIdx = colMap.get('receivedat');

  // 5. Fetch table rows
  const rowsRes = await fetch(`${base}/tables/CandidateTable/rows`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!rowsRes.ok) {
    const errText = await rowsRes.text();
    logger.error({ status: rowsRes.status, body: errText }, 'Graph table rows fetch failed');
    throw new Error(`Graph table rows fetch failed with status ${rowsRes.status}: ${errText.slice(0, 200)}`);
  }
  const rowsData: any = await rowsRes.json();
  const rowsList: any[] = rowsData.value || [];

  const currentUuids: string[] = [];
  const currentRowsData: RowSnapshotData[] = [];
  const warnings: string[] = [];

  for (const r of rowsList) {
    const vals = Array.isArray(r.values?.[0]) ? r.values[0] : [];
    const rawId = vals[idColIdx];
    if (typeof rawId === 'string' && rawId.trim()) {
      const trimmedId = rawId.trim();
      currentUuids.push(trimmedId);
      currentRowsData.push({
        candidateId: trimmedId,
        candidateName: nameColIdx !== undefined && vals[nameColIdx] ? String(vals[nameColIdx]).trim() : null,
        candidateNumber: numberColIdx !== undefined && vals[numberColIdx] ? String(vals[numberColIdx]).trim() : null,
        email: emailColIdx !== undefined && vals[emailColIdx] ? String(vals[emailColIdx]).trim() : null,
        phone: phoneColIdx !== undefined && vals[phoneColIdx] ? String(vals[phoneColIdx]).trim() : null,
        appliedRole: roleColIdx !== undefined && vals[roleColIdx] ? String(vals[roleColIdx]).trim() : null,
        sourceEmailId: sourceEmailColIdx !== undefined && vals[sourceEmailColIdx] ? String(vals[sourceEmailColIdx]).trim() : null,
        receivedAt: receivedAtColIdx !== undefined && vals[receivedAtColIdx] ? String(vals[receivedAtColIdx]).trim() : null,
        rawValues: vals,
      });
    } else {
      warnings.push(`Row index ${r.index} has empty or non-string "id" value — skipped from UUID tracking.`);
    }
  }

  // 6. Compare with previous snapshot
  const previousSnapshot = await prisma.excelCandidateSnapshot.findFirst({
    where: { driveItemId },
    orderBy: { snapshotAt: 'desc' },
  });

  const now = new Date();
  const newlyDetectedRemovals: Array<{
    candidateId: string;
    candidateName: string | null;
    candidateNumber: string | null;
    lastSeenAt: string;
    detectedAt: string;
  }> = [];

  if (!previousSnapshot) {
    // Initial baseline creation
    await prisma.excelCandidateSnapshot.create({
      data: {
        id: randomUUID(),
        driveItemId,
        worksheetName: 'Candidates',
        tableName: 'CandidateTable',
        candidateUuids: currentUuids,
        rowsData: currentRowsData as any,
        snapshotAt: now,
      },
    });

    const activeRemovalsCount = await prisma.excelDeletionRecord.count({
      where: { status: 'DETECTED_REMOVAL' },
    });

    logger.info({ driveItemId, count: currentUuids.length }, 'Initial Excel candidate baseline snapshot established.');

    return {
      ok: true,
      httpStatus: 200,
      driveItemId,
      worksheetName: 'Candidates',
      tableName: 'CandidateTable',
      totalExcelRows: rowsList.length,
      currentUuids,
      isInitialBaseline: true,
      baselineTimestamp: now.toISOString(),
      newlyDetectedRemovals: [],
      activeRemovalsCount,
      warnings,
    };
  }

  // Previous snapshot exists — detect missing UUIDs
  const currentUuidSet = new Set(currentUuids);
  const prevRowsMap = new Map<string, RowSnapshotData>();
  if (Array.isArray(previousSnapshot.rowsData)) {
    (previousSnapshot.rowsData as any[]).forEach((row: RowSnapshotData) => {
      if (row.candidateId) prevRowsMap.set(row.candidateId, row);
    });
  }

  const missingUuids = previousSnapshot.candidateUuids.filter((uuid) => !currentUuidSet.has(uuid));

  for (const missingUuid of missingUuids) {
    // Check if an existing open deletion record already exists
    const existingRecord = await prisma.excelDeletionRecord.findFirst({
      where: {
        candidateId: missingUuid,
        source: 'EXCEL',
        status: { in: ['DETECTED_REMOVAL', 'EXCLUDED'] },
      },
    });

    if (!existingRecord) {
      // Find candidate in PostgreSQL for supplementary name/number if not in snapshot
      const candidateInDb = await prisma.candidate.findUnique({
        where: { id: missingUuid },
      });

      const prevRow = prevRowsMap.get(missingUuid);
      const candidateName = prevRow?.candidateName || candidateInDb?.name || null;
      const candidateNumber = prevRow?.candidateNumber || null;

      const created = await prisma.excelDeletionRecord.create({
        data: {
          id: randomUUID(),
          candidateId: missingUuid,
          candidateName,
          candidateNumber,
          source: 'EXCEL',
          status: 'DETECTED_REMOVAL',
          lastSeenAt: previousSnapshot.snapshotAt,
          detectedAt: now,
          updatedAt: now,
          details: (prevRow || candidateInDb) as any,
        },
      });

      newlyDetectedRemovals.push({
        candidateId: created.candidateId,
        candidateName: created.candidateName,
        candidateNumber: created.candidateNumber,
        lastSeenAt: created.lastSeenAt.toISOString(),
        detectedAt: created.detectedAt.toISOString(),
      });

      // Audit log entry
      await prisma.auditLog.create({
        data: {
          actor: 'excel_inspector',
          action: 'excel_candidate_removal_detected',
          entity: 'Candidate',
          entityId: missingUuid,
          result: 'info',
          payload: {
            candidateName,
            candidateNumber,
            lastSeenAt: previousSnapshot.snapshotAt.toISOString(),
            detectedAt: now.toISOString(),
            source: 'EXCEL',
          },
        },
      });

      logger.warn(
        { candidateId: missingUuid, candidateName },
        'Excel candidate row removal detected and recorded.'
      );
    }
  }

  // Check if any candidate previously marked DETECTED_REMOVAL has been restored
  for (const presentUuid of currentUuids) {
    const openRecord = await prisma.excelDeletionRecord.findFirst({
      where: {
        candidateId: presentUuid,
        source: 'EXCEL',
        status: 'DETECTED_REMOVAL',
      },
    });
    if (openRecord) {
      await prisma.excelDeletionRecord.update({
        where: { id: openRecord.id },
        data: {
          status: 'RESTORED',
          restoredAt: now,
        },
      });

      await prisma.auditLog.create({
        data: {
          actor: 'excel_inspector',
          action: 'excel_candidate_restoration_detected',
          entity: 'Candidate',
          entityId: presentUuid,
          result: 'info',
          payload: {
            previousDetectionId: openRecord.id,
            restoredAt: now.toISOString(),
          },
        },
      });

      logger.info({ candidateId: presentUuid }, 'Excel candidate row reappearance detected — marked RESTORED.');
    }
  }

  // Update snapshot to current verified state
  await prisma.excelCandidateSnapshot.create({
    data: {
      id: randomUUID(),
      driveItemId,
      worksheetName: 'Candidates',
      tableName: 'CandidateTable',
      candidateUuids: currentUuids,
      rowsData: currentRowsData as any,
      snapshotAt: now,
    },
  });

  const activeRemovalsCount = await prisma.excelDeletionRecord.count({
    where: { status: 'DETECTED_REMOVAL' },
  });

  return {
    ok: true,
    httpStatus: 200,
    driveItemId,
    worksheetName: 'Candidates',
    tableName: 'CandidateTable',
    totalExcelRows: rowsList.length,
    currentUuids,
    isInitialBaseline: false,
    baselineTimestamp: now.toISOString(),
    newlyDetectedRemovals,
    activeRemovalsCount,
    warnings,
  };
}

export interface DeletedCandidatesQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string; // 'all' | 'DETECTED_REMOVAL' | 'EXCLUDED' | 'RESTORED'
  source?: string; // 'all' | 'EXCEL' | 'DATABASE' | 'SYSTEM'
}

export async function listDeletedCandidates(q: DeletedCandidatesQuery) {
  const page = Math.max(1, q.page || 1);
  const pageSize = Math.min(100, Math.max(1, q.pageSize || 10));
  const skip = (page - 1) * pageSize;

  const where: any = {};

  if (q.status && q.status !== 'all') {
    where.status = q.status;
  }

  if (q.source && q.source !== 'all') {
    where.source = q.source;
  }

  if (q.search && q.search.trim()) {
    const s = q.search.trim();
    where.OR = [
      { candidateNumber: { contains: s, mode: 'insensitive' } },
      { candidateName: { contains: s, mode: 'insensitive' } },
      { candidateId: { contains: s, mode: 'insensitive' } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.excelDeletionRecord.findMany({
      where,
      orderBy: { detectedAt: 'desc' },
      skip,
      take: pageSize,
    }),
    prisma.excelDeletionRecord.count({ where }),
  ]);

  return {
    items: items.map((r) => ({
      id: r.id,
      candidateNumber: r.candidateNumber || '—',
      candidateName: r.candidateName || 'Unknown',
      candidateId: r.candidateId,
      source: r.source, // 'EXCEL' | 'DATABASE' | 'SYSTEM'
      status: r.status, // 'DETECTED_REMOVAL' | 'EXCLUDED' | 'RESTORED'
      lastSeenAt: r.lastSeenAt.toISOString(),
      detectedAt: r.detectedAt.toISOString(),
      restoredAt: r.restoredAt ? r.restoredAt.toISOString() : null,
      details: r.details,
    })),
    total,
    page,
    pageSize,
  };
}

export async function getDeletedCandidateById(id: string) {
  const record = await prisma.excelDeletionRecord.findUnique({
    where: { id },
  });
  if (!record) return null;

  // Supplementary candidate details from PostgreSQL if present
  const candidate = await prisma.candidate.findUnique({
    where: { id: record.candidateId },
    include: {
      applications: true,
      attachments: true,
    },
  });

  return {
    ...record,
    candidateInDb: candidate ? {
      name: candidate.name,
      email: candidate.email,
      phone: candidate.phone,
      appliedRole: candidate.appliedRole,
      processingStatus: candidate.processingStatus,
      receivedAt: candidate.receivedAt.toISOString(),
    } : null,
  };
}

