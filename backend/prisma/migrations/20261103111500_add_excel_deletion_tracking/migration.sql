-- CreateTable
CREATE TABLE "ExcelCandidateSnapshot" (
    "id" TEXT NOT NULL,
    "driveItemId" TEXT NOT NULL,
    "worksheetName" TEXT NOT NULL DEFAULT 'Candidates',
    "tableName" TEXT NOT NULL DEFAULT 'CandidateTable',
    "candidateUuids" TEXT[],
    "rowsData" JSONB NOT NULL,
    "snapshotAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExcelCandidateSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExcelDeletionRecord" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "candidateNumber" TEXT,
    "candidateName" TEXT,
    "source" TEXT NOT NULL DEFAULT 'EXCEL',
    "status" TEXT NOT NULL DEFAULT 'DETECTED_REMOVAL',
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restoredAt" TIMESTAMP(3),
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExcelDeletionRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExcelCandidateSnapshot_snapshotAt_idx" ON "ExcelCandidateSnapshot"("snapshotAt");

-- CreateIndex
CREATE INDEX "ExcelDeletionRecord_candidateId_idx" ON "ExcelDeletionRecord"("candidateId");

-- CreateIndex
CREATE INDEX "ExcelDeletionRecord_status_idx" ON "ExcelDeletionRecord"("status");

-- CreateIndex
CREATE INDEX "ExcelDeletionRecord_source_idx" ON "ExcelDeletionRecord"("source");

