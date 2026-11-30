-- Add missing fields for document metadata and primary CV designation
ALTER TABLE "CandidateDocument" ADD COLUMN "isPrimary" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CandidateDocument" ADD COLUMN "driveId" TEXT;
ALTER TABLE "CandidateDocument" ADD COLUMN "itemId" TEXT;
ALTER TABLE "CandidateDocument" ADD COLUMN "graphWebUrl" TEXT;

-- Create unique constraint on (candidateId, driveId, itemId) for idempotency
CREATE UNIQUE INDEX "CandidateDocument_candidateId_driveId_itemId_unique" ON "CandidateDocument"("candidateId", "driveId", "itemId");

-- Create index for primary CV lookup
CREATE INDEX "CandidateDocument_candidateId_isPrimary_idx" ON "CandidateDocument"("candidateId", "isPrimary") WHERE "isPrimary" = true;
