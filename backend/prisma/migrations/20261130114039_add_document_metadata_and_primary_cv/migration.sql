-- Ensure base CandidateDocument table exists on fresh databases
CREATE TABLE IF NOT EXISTS "CandidateDocument" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "oneDriveUrl" TEXT,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "pageCount" INTEGER,
    "ocrApplied" BOOLEAN NOT NULL DEFAULT false,
    "confidence" DOUBLE PRECISION,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sourceEmailId" TEXT,
    "sourceAttachmentId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "isLatest" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CandidateDocument_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CandidateDocument_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "CandidateDocument_candidateId_idx" ON "CandidateDocument"("candidateId");
CREATE INDEX IF NOT EXISTS "CandidateDocument_isLatest_idx" ON "CandidateDocument"("isLatest");
CREATE INDEX IF NOT EXISTS "CandidateDocument_type_idx" ON "CandidateDocument"("type");
CREATE INDEX IF NOT EXISTS "CandidateDocument_uploadedAt_idx" ON "CandidateDocument"("uploadedAt");

-- Add missing fields for document metadata and primary CV designation
ALTER TABLE "CandidateDocument" ADD COLUMN IF NOT EXISTS "isPrimary" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CandidateDocument" ADD COLUMN IF NOT EXISTS "driveId" TEXT;
ALTER TABLE "CandidateDocument" ADD COLUMN IF NOT EXISTS "itemId" TEXT;
ALTER TABLE "CandidateDocument" ADD COLUMN IF NOT EXISTS "graphWebUrl" TEXT;

-- Create unique constraint on (candidateId, driveId, itemId) for idempotency
CREATE UNIQUE INDEX IF NOT EXISTS "CandidateDocument_candidateId_driveId_itemId_unique" ON "CandidateDocument"("candidateId", "driveId", "itemId");

-- Create index for primary CV lookup
CREATE INDEX IF NOT EXISTS "CandidateDocument_candidateId_isPrimary_idx" ON "CandidateDocument"("candidateId", "isPrimary") WHERE "isPrimary" = true;
