-- AlterTable
-- Safe additive migration: adds columns only if they don't already exist
-- Compatible with production databases where these columns may have been added manually
ALTER TABLE "Candidate" ADD COLUMN IF NOT EXISTS "location" TEXT;
ALTER TABLE "Candidate" ADD COLUMN IF NOT EXISTS "resumeUrl" TEXT;
