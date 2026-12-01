-- Migration: Separate sourceEmailId semantics
-- Add new field for EmailMessage foreign key
-- Preserve historical data in sourceEmailId for rollback

-- Step 1: Add new column for EmailMessage UUID foreign key
ALTER TABLE "Candidate" ADD COLUMN "sourceEmailMessageId" TEXT;

-- Step 2: Add index for foreign key lookup
CREATE INDEX "Candidate_sourceEmailMessageId_idx" ON "Candidate"("sourceEmailMessageId");

-- Step 3: Migrate UUID values from sourceEmailId to sourceEmailMessageId
-- Only migrate values that are valid UUIDs (EmailMessage IDs)
UPDATE "Candidate"
SET "sourceEmailMessageId" = "sourceEmailId"
WHERE "sourceEmailId" IS NOT NULL
  AND "sourceEmailId" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

-- Step 4: For email address values, find corresponding EmailMessage
-- This handles cases where sourceEmailId contains sender email instead of UUID
UPDATE "Candidate" c
SET "sourceEmailMessageId" = (
  SELECT em.id
  FROM "EmailMessage" em
  WHERE em."fromEmail" = c."sourceEmailId"
    AND em."candidateId" = c.id
  LIMIT 1
)
WHERE c."sourceEmailId" IS NOT NULL
  AND c."sourceEmailId" LIKE '%@%'
  AND c."sourceEmailMessageId" IS NULL;

-- Step 5: Add foreign key constraint (optional, can be added later after verification)
-- Commented out for safety during initial migration
-- ALTER TABLE "Candidate" ADD CONSTRAINT "Candidate_sourceEmailMessageId_fkey" 
--   FOREIGN KEY ("sourceEmailMessageId") REFERENCES "EmailMessage"("id") ON DELETE SET NULL;

-- Note: sourceEmailId is preserved for backward compatibility and rollback
-- It will be deprecated in future versions but not dropped in this migration
