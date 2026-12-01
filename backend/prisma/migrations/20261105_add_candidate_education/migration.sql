-- Add CandidateEducation table for structured multi-degree storage
-- Preserves existing degree, college, graduationYear fields for backward compatibility

CREATE TABLE IF NOT EXISTS "CandidateEducation" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "degree" TEXT NOT NULL,
    "specialization" TEXT,
    "institution" TEXT,
    "startYear" INTEGER,
    "completionYear" INTEGER,
    "expectedYear" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'unclear',
    "sourceDocumentId" TEXT,
    "sourceFileName" TEXT,
    "pageNumber" INTEGER,
    "sourceText" TEXT,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "reviewStatus" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CandidateEducation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CandidateEducation_candidateId_idx" ON "CandidateEducation"("candidateId");
CREATE INDEX "CandidateEducation_degree_idx" ON "CandidateEducation"("degree");
CREATE INDEX "CandidateEducation_completionYear_idx" ON "CandidateEducation"("completionYear");

ALTER TABLE "CandidateEducation" ADD CONSTRAINT "CandidateEducation_candidateId_fkey" 
    FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
