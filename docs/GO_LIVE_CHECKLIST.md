# RecruitFlow — Go-Live Checklist

Complete every item in this checklist before launching RecruitFlow in production. Each item must be marked ✅ with evidence.

---

## 1. Infrastructure

- [ ] Server provisioned with minimum 2 CPU, 4 GB RAM, 50 GB storage
- [ ] Docker Engine 24+ and Docker Compose v2 installed
- [ ] Domain names configured:
  - [ ] Frontend: `recruitflow.yourcompany.com`
  - [ ] Backend API: `api.recruitflow.yourcompany.com`
- [ ] SSL certificates obtained and auto-renewing (Let's Encrypt / Caddy)
- [ ] Reverse proxy (nginx or Caddy) configured and tested
- [ ] Server firewall: only ports 22, 80, 443 exposed to internet (5432 and 6379 bound to 127.0.0.1)
- [ ] Automated daily database backup configured and tested (see `docs/DATABASE_BACKUP_AND_RESTORE.md`)
- [ ] Backup restore tested to a temporary database

---

## 2. Environment Configuration

- [ ] `backend/.env.production` created from `backend/.env.example`
- [ ] All **Required** variables populated (see `docs/ENVIRONMENT_VARIABLES.md`)
- [ ] `DATABASE_URL` points to production database
- [ ] `REDIS_URL` includes password (`redis://:password@host:6379`)
- [ ] `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID` set
- [ ] `MICROSOFT_REDIRECT_URI` matches Entra app registration exactly
- [ ] `TOKEN_ENCRYPTION_KEY` generated with `openssl rand -base64 32`
- [ ] `INTEGRATION_API_KEY` generated with `openssl rand -hex 32`
- [ ] `CORS_ORIGIN` set to production frontend URL only
- [ ] `BACKEND_PUBLIC_URL` set to production backend HTTPS URL
- [ ] `NODE_ENV=production`
- [ ] `.env.production` **not** committed to version control
- [ ] Root `.env` or `.env.production` has `VITE_API_BASE_URL` for frontend build

---

## 3. Microsoft 365 Setup

- [ ] Entra app registration completed (see `docs/MICROSOFT_365_SETUP.md`)
- [ ] All required Graph delegated permissions granted with admin consent:
  - [ ] `Mail.Read`
  - [ ] `Mail.ReadWrite`
  - [ ] `Files.ReadWrite.All`
  - [ ] `Sites.ReadWrite.All`
  - [ ] `offline_access`
  - [ ] `User.Read`
- [ ] Redirect URI registered in Entra matches `MICROSOFT_REDIRECT_URI`
- [ ] Shared recruitment mailbox created (`recruitment@yourcompany.com`)
- [ ] Dedicated CV intake folder configured in the mailbox

---

## 4. Database

- [ ] PostgreSQL running and healthy (`docker compose ps`)
- [ ] All Prisma migrations applied (`prisma migrate status` shows all Applied)
- [ ] Database accessible from the backend container
- [ ] `Candidate`, `CandidateDocument`, `EmailMessage`, `MailboxConnection`, `ExcelWorkbook` tables exist
- [ ] `deletedAt` column and index exist on `Candidate` table

---

## 5. Application Build & Deployment

- [ ] `docker compose -f docker-compose.prod.yml up -d --build` completed without errors
- [ ] All containers running and healthy (`docker compose ps`)
- [ ] `GET https://api.recruitflow.yourcompany.com/api/health` returns `{"status":"ok"}`
- [ ] `GET https://api.recruitflow.yourcompany.com/api/ready` returns `{"status":"ready","checks":{"database":"up","redis":"up"}}`
- [ ] Frontend accessible at `https://recruitflow.yourcompany.com`
- [ ] Frontend communicates with backend (candidates list loads)

---

## 6. Microsoft 365 OAuth Authorization

- [ ] Initial OAuth flow completed via admin dashboard
- [ ] Dashboard shows **Connected** with recruitment mailbox email
- [ ] Manual sync test (`POST /api/integrations/microsoft/sync`) processes without errors
- [ ] Token refresh works (verify by checking `MailboxConnection.tokenExpiresAt` is in the future)

---

## 7. CV Pipeline Verification

- [ ] Send a test PDF CV to the recruitment mailbox
- [ ] Verify candidate appears in the application within 2 minutes
- [ ] Send a test invoice PDF to the mailbox
- [ ] Verify invoice is **rejected** (no candidate created)
- [ ] Send a corrupt/empty PDF
- [ ] Verify it is **rejected** (no candidate created)

---

## 8. Excel Synchronization

- [ ] Excel workbook configured in admin dashboard
- [ ] After CV ingestion, candidate row appears in the Excel workbook
- [ ] Recruiter's custom columns and formatting are preserved after sync
- [ ] Resume hyperlink in Excel opens the correct OneDrive document

---

## 9. Security Verification

- [ ] All API endpoints return HTTPS (no mixed content)
- [ ] Integration endpoints return 401 without valid `INTEGRATION_API_KEY` header
- [ ] `npm audit` shows no **critical** or **high** vulnerabilities in backend
- [ ] No secrets or tokens appear in application logs
- [ ] Database is not accessible from outside the server (port 5432 not reachable from internet)

---

## 10. Monitoring & Alerts

- [ ] Server monitoring configured (CPU, memory, disk usage alerts)
- [ ] Log aggregation set up (optional: Loki, Datadog, or similar)
- [ ] Alert configured if `/api/ready` returns non-200 for >5 minutes

---

## Sign-Off

| Role | Name | Date | Signature |
|---|---|---|---|
| IT Administrator | | | |
| HR/Recruitment Lead | | | |
| Application Owner | | | |
