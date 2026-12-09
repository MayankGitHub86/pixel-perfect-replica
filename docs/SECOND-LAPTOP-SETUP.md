# RecruitFlow — Second Laptop Setup Guide (Windows 11 + Docker Desktop)

This guide covers cloning RecruitFlow onto a fresh Windows 11 laptop with Docker Desktop installed and running the full local stack (PostgreSQL 16, Redis 7, Express + BullMQ backend, and React/TanStack frontend).

---

## 1. Prerequisites

- **Git** for Windows
- **Node.js** `v22+` (Dockerfile targets `node:22-alpine`; verified on Node `v24.18.0` / npm `11.16.0`)
- **Docker Desktop** (running with Linux containers enabled)

---

## 2. Clone the Repository

```powershell
git clone https://github.com/MayankGitHub86/pixel-perfect-replica.git
cd pixel-perfect-replica
git checkout fix/cv-display-consolidation
```

## 2A. Automated Windows Setup & Startup Scripts

After creating `backend\.env` and `frontend\.env` (Sections 3 & 6), you can run:

- **One-shot setup & verification:** `.\scripts\setup-windows.ps1` (checks Node/Docker, runs `npm ci`, starts Postgres/Redis, runs `prisma generate` + `prisma migrate deploy`, and runs typecheck/build/tests).
- **Daily startup:** `.\scripts\start-windows.ps1` (starts Postgres/Redis, backend `:3000`, and frontend `:8080` without reinstalling dependencies).
- **Restore migration package:** `.\scripts\restore-migration.ps1 -MigrationDir C:\RecruitFlow-Migration -TargetDb recruitment_restored` (verifies SHA-256 checksums, restores PostgreSQL dump into an isolated database, and extracts `backend-storage.zip` into `backend\storage`).

---

## 3. Configure Backend Environment

Create `backend/.env` from the template (never commit `.env` files):

```powershell
Copy-Item backend\.env.example backend\.env
```

Edit `backend/.env` and configure the following variables:

| Variable | Required | Purpose / Notes |
|---|---|---|
| `PORT` | Yes | Backend HTTP port (default `3000`) |
| `NODE_ENV` | Yes | `development` for local runs |
| `CORS_ORIGIN` | Yes | Must include `http://localhost:8080` (e.g. `http://localhost:5173,http://localhost:8080`) |
| `POSTGRES_HOST_PORT` | Yes | Host port mapped to Postgres container `5432` (default `5433` in `docker-compose.yml`) |
| `REDIS_HOST_PORT` | Yes | Host port mapped to Redis container `6379` (default `6380` in `docker-compose.yml`) |
| `DATABASE_URL` | Yes | Local host connection matching `POSTGRES_HOST_PORT` (e.g. `postgresql://postgres:password@localhost:5433/recruitment`) |
| `REDIS_URL` | Yes | Local host connection matching `REDIS_HOST_PORT` (e.g. `redis://localhost:6380`) |
| `MICROSOFT_CLIENT_ID` | Yes | Microsoft Entra ID / Azure App Registration Client ID |
| `MICROSOFT_CLIENT_SECRET` | Yes | Microsoft App Registration Client Secret |
| `MICROSOFT_TENANT_ID` | Yes | `consumers` (personal Outlook), `common`, or company Entra ID Tenant ID |
| `MICROSOFT_REDIRECT_URI` | Yes | `http://localhost:3000/api/integrations/microsoft/callback` |
| `MICROSOFT_MAILBOX_USER` | Optional | Shared mailbox UPN/ID (`/users/{id}`); leave unset for `/me` mode |
| `TOKEN_ENCRYPTION_KEY` | Yes | 32-byte base64 AES-256-GCM key for OAuth token encryption at rest |
| `BACKEND_PUBLIC_URL` | Prod only | Public HTTPS URL for production Excel CV hyperlinks (leave empty in dev) |
| `INTEGRATION_API_KEY` | Prod only | Protects `POST /api/integrations/microsoft/sync` when `NODE_ENV=production` |

Generate a fresh 32-byte base64 `TOKEN_ENCRYPTION_KEY` with Node.js:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

---

## 4. Start PostgreSQL 16 and Redis 7 via Docker Desktop

Ensure Docker Desktop is running, then start the database and queue containers from the repository root:

```powershell
docker compose --env-file backend\.env up -d postgres redis
```

> **Note on `--env-file`:** `docker-compose.yml` defaults `POSTGRES_HOST_PORT` to `5433` and `REDIS_HOST_PORT` to `6380` and declares `env_file: .env` for the optional containerized `backend` service. Passing `--env-file backend\.env` (or starting only `postgres redis`) avoids missing root `.env` errors while keeping secrets inside `backend/.env`.

Verify both containers report `healthy`:

```powershell
docker compose --env-file backend\.env ps
```

---

## 5. Install Backend Dependencies & Initialize Database

```powershell
cd backend
npm ci
npx prisma generate
npx prisma migrate deploy
```

Verify Prisma schema and migration status:

```powershell
npx prisma validate
npx prisma migrate status
```

Start the backend server (runs Express REST API on `:3000`, in-process BullMQ workers `email-processing` & `excel-sync`, and the 60-second Outlook sync scheduler):

```powershell
npm run dev
```

---

## 6. Configure & Start Frontend

Open a second terminal at the repository root:

```powershell
cd frontend
Copy-Item .env.example .env
```

Ensure `frontend/.env` contains:

```env
VITE_API_BASE_URL=http://localhost:3000
```

Install dependencies and start the Vite / TanStack Start dev server:

```powershell
npm ci
npm run dev
```

The frontend is served at `http://localhost:8080`.

---

## 7. Verification Checklist

1. **Backend readiness:**
   ```powershell
   Invoke-RestMethod http://localhost:3000/api/ready
   ```
   Expected response: `status: "ready"`, `checks.database: "up"`, `checks.redis: "up"`.
2. **Backend checks (from `backend/`):**
   ```powershell
   npm run typecheck
   npm run build
   npm test
   ```
3. **Frontend checks (from `frontend/`):**
   ```powershell
   npm run typecheck
   npm test
   npm run build
   ```
4. **Connect Outlook:** Open `http://localhost:8080/settings` and click **Connect Outlook** to complete Microsoft OAuth 2.0 PKCE sign-in.

---

## 8. Troubleshooting

- **`docker compose config` fails looking for `.env`:** Pass `--env-file backend\.env` when invoking `docker compose`.
- **PostgreSQL or Redis connection refused:** Verify `POSTGRES_HOST_PORT` (`5433`) and `REDIS_HOST_PORT` (`6380`) in `backend/.env` match `DATABASE_URL` and `REDIS_URL`, and that Docker Desktop is running.
- **CORS errors in browser:** Confirm `CORS_ORIGIN` in `backend/.env` includes `http://localhost:8080`.
- **Docker Compose production deployment:** See [PRODUCTION_DEPLOYMENT.md](PRODUCTION_DEPLOYMENT.md) (`docker-compose.prod.yml`).
