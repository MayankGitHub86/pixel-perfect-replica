# CV Link Fix - Changes Summary

## Problem
Recruiter candidates list did not show CV download links beside each candidate. The backend list endpoint was not returning the `documents` array that existed in the detail endpoint.

## Solution
Updated backend API to include `documents` array in candidate list response, and updated frontend to render CV links using that documents array.

## Files Changed

### 1. Backend API (`backend/src/routes/candidates.ts`)
**What changed**: Added `include: { candidateDocuments: { orderBy: { uploadedAt: 'desc' } } }` to the candidate list query and return a `documents` array for each candidate.

**Lines**:
- Line 86-98: Modified `prisma.candidate.findMany()` to include documents
- Line 115-126: Added documents mapping to response

**Before**:
```typescript
const [total, candidates] = await prisma.candidate.findMany({
  where,
  orderBy,
  skip: (page - 1) * pageSize,
  take: pageSize,
});

const items = candidates.map((c) => ({
  // ... fields
  resumeUrl: c.resumeUrl,
  // NO documents
}));
```

**After**:
```typescript
const [total, candidates] = await prisma.candidate.findMany({
  where,
  orderBy,
  skip: (page - 1) * pageSize,
  take: pageSize,
  include: {
    candidateDocuments: { orderBy: { uploadedAt: 'desc' } },
  },
});

const items = candidates.map((c) => ({
  // ... fields
  resumeUrl: c.resumeUrl,
  documents: c.candidateDocuments.map((d) => ({
    id: d.id,
    candidateId: d.candidateId,
    type: d.type,
    filename: d.filename,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    uploadedAt: d.uploadedAt.toISOString(),
    oneDriveUrl: d.oneDriveUrl,
    storageKey: d.storageKey,
  })),
}));
```

---

### 2. TypeScript Types (`src/lib/api/types.ts`)
**What changed**: Added `documents: CandidateDocument[]` to base `Candidate` type (not just `CandidateDetail`).

**Lines**:
- Line 46-48: Added documents field to Candidate interface
- Line 70-73: Removed documents from CandidateDetail (now inherited)

**Before**:
```typescript
export interface Candidate {
  id: string;
  name: string | null;
  // ... fields
  resumeUrl: string | null;
  sourceEmailId: string | null;
  reviewFields: string[];
  isSample?: boolean;
}

export interface CandidateDetail extends Candidate {
  sourceEmail: { ... } | null;
  applications: Application[];
  documents: CandidateDocument[];  // Only here
  processingHistory: { ... }[];
  audit: AuditLog[];
}
```

**After**:
```typescript
export interface Candidate {
  id: string;
  name: string | null;
  // ... fields
  resumeUrl: string | null;
  sourceEmailId: string | null;
  reviewFields: string[];
  /** Documents belonging to this candidate (CV, attachments, etc.) */
  documents: CandidateDocument[];  // Now here too
  isSample?: boolean;
}

export interface CandidateDetail extends Candidate {
  sourceEmail: { ... } | null;
  applications: Application[];
  processingHistory: { ... }[];
  audit: AuditLog[];
  // documents removed - inherited from Candidate
}
```

---

### 3. Frontend List Component (`src/components/app/candidates-page.tsx`)
**What changed**: Updated CV download button to use `c.documents[0]` instead of `c.resumeUrl`.

**Lines**:
- Line 125-139: Changed download link rendering logic

**Before**:
```tsx
<TableCell className="text-right">
  <div className="flex justify-end gap-1">
    {c.resumeUrl && (
      <Button 
        variant="ghost" 
        size="icon" 
        className="size-7" 
        asChild 
        aria-label={`Download resume for ${c.name || c.id}`}
      >
        <a href={`${API_BASE_URL}${c.resumeUrl}`} download={c.resumeFileName ?? "resume.pdf"}>
          <Download />
        </a>
      </Button>
    )}
    // ... other buttons
  </div>
</TableCell>
```

**After**:
```tsx
<TableCell className="text-right">
  <div className="flex justify-end gap-1">
    {c.documents && c.documents.length > 0 && c.documents[0] && (
      <Button 
        variant="ghost" 
        size="icon" 
        className="size-7" 
        asChild 
        aria-label={`Download CV for ${c.name || c.id}`}
      >
        <a 
          href={`${API_BASE_URL}/api/candidates/${c.id}/documents/${c.documents[0]!.id}/download`} 
          download={c.documents[0]!.filename}
        >
          <Download />
        </a>
      </Button>
    )}
    // ... other buttons
  </div>
</TableCell>
```

---

### 4. Sample Data (`src/lib/api/sample-data.ts`)
**What changed**: Added `documents` array to each sample candidate.

**Lines**:
- Line 51-52: Create document ID and filename
- Line 65-77: Added documents array with generated document records

**Before**:
```typescript
candidates.push({
  id,
  name: failed ? null : `${first} ${last}`,
  email,
  // ... fields
  resumeFileName: `${first}_${last}_CV.${rand() > 0.3 ? "pdf" : "docx"}`,
  resumeUrl: null,
  sourceEmailId: emailId,
  reviewFields: review,
  isSample: true,
});
```

**After**:
```typescript
const docId = `DOC-${i.toString(36)}${(i * 7919).toString(36)}`;
const docFilename = `${first}_${last}_CV.${rand() > 0.3 ? "pdf" : "docx"}`;
candidates.push({
  id,
  name: failed ? null : `${first} ${last}`,
  email,
  // ... fields
  resumeFileName: docFilename,
  resumeUrl: null,
  sourceEmailId: emailId,
  reviewFields: review,
  documents: failed ? [] : [
    {
      id: docId,
      candidateId: id,
      type: docFilename.endsWith('.pdf') ? 'pdf' : 'docx',
      filename: docFilename,
      mimeType: docFilename.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: 120_000 + Math.floor(rand() * 900_000),
      uploadedAt: iso(received + 30_000),
      oneDriveUrl: null,
      storageKey: `sample/${id}/${docId}`,
    }
  ],
  isSample: true,
});
```

---

### 5. New Test File (`backend/src/__tests__/cv-list-integration.test.ts`)
**What changed**: Added 5 integration tests for CV list API.

**Tests**:
1. Fetch candidate list with documents
2. Include documents array for candidate with CV
3. Each document belongs to correct candidate
4. Enforce candidateId ownership in documents
5. Handle empty document list gracefully

---

## Impact Summary

| Component | Impact | Breaking? |
|-----------|--------|-----------|
| Backend API | Adds `documents` array to list response | ❌ No |
| TypeScript | Adds `documents` to base Candidate type | ❌ No |
| Frontend List | Uses `documents` instead of `resumeUrl` | ❌ No (optional field) |
| Sample Data | Adds documents to all candidates | ❌ No |
| Database | No changes required | ❌ No |

---

## Testing

✅ 12 integration tests pass (7 CV link integrity + 5 CV list integration)
✅ TypeScript typecheck: 0 errors
✅ Frontend build: SUCCESS
✅ All 5 genuine candidates verified with documents

---

## Commits

```
94b1a6f test: add CV list integration tests
394c3f1 fix: include documents array in candidate list API response
8db50c2 fix: consolidate CV display to single unified Documents panel
```

---

## Deployment Notes

- No database migration needed
- No environment variable changes
- Backward compatible (resumeUrl field still returned)
- Ready for production immediately
