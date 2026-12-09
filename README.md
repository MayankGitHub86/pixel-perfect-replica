# RecruitFlow

Automated recruitment pipeline for ingesting CVs from Microsoft Outlook, extracting structured candidate profiles (PDF, DOCX, and OCR), storing resumes in OneDrive, persisting records in PostgreSQL via Prisma, and synchronizing candidate rosters to Excel.

## Architecture

- **Frontend** (`frontend/`): React 19, TanStack Start, TypeScript, Tailwind CSS v4, Vite, Nitro
- **Backend** (`backend/`): Node.js, Express, TypeScript, Prisma ORM, BullMQ workers
- **Database & Queue**: PostgreSQL 16 (`recruitment`), Redis 7 (BullMQ `email-processing` and `excel-sync` queues)
- **External Integrations**: Microsoft Identity OAuth 2.0 (PKCE) & Microsoft Graph API v1.0 (Outlook, OneDrive, Excel)

## Local Development

### 1. Start PostgreSQL and Redis

```sh
docker compose up -d postgres redis
```

### 2. Backend Setup

```sh
cd backend
cp .env.example .env
# Configure DATABASE_URL, REDIS_URL, MICROSOFT_*, and TOKEN_ENCRYPTION_KEY
npm install
npx prisma migrate deploy
npm run dev
```

The backend API and BullMQ workers listen on `http://localhost:3000` (health check: `GET /api/ready`).

### 3. Frontend Setup

```sh
cd frontend
cp .env.example .env
# Set VITE_API_BASE_URL=http://localhost:3000
npm install
npm run dev
```

The frontend dev server runs on `http://localhost:8080`.

## Documentation

- [Second Laptop Setup (Windows 11 + Docker)](docs/SECOND-LAPTOP-SETUP.md)
- [Environment Variables](docs/ENVIRONMENT_VARIABLES.md)
- [Microsoft 365 Setup](docs/MICROSOFT_365_SETUP.md)
- [Production Deployment](docs/PRODUCTION_DEPLOYMENT.md)
- [Database Backup and Restore](docs/DATABASE_BACKUP_AND_RESTORE.md)
- [Operations and Troubleshooting](docs/OPERATIONS_AND_TROUBLESHOOTING.md)
- [Security Findings](docs/SECURITY_FINDINGS.md)
- [Production Readiness](docs/PRODUCTION_READINESS.md)
- [Go-Live Checklist](docs/GO_LIVE_CHECKLIST.md)
- [Company Onboarding Checklist](docs/COMPANY_ONBOARDING_CHECKLIST.md)
- [Native Dependencies](docs/NATIVE_DEPENDENCIES.md)
- [Backend API Contract (Proposed)](docs/INTEGRATION.md)
