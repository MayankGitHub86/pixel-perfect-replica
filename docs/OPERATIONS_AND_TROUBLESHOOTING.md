# RecruitFlow — Operations & Troubleshooting Guide

This guide helps administrators diagnose and resolve common production issues.

---

## Health Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Liveness check — always returns 200 if the Node.js process is alive |
| `GET /api/ready` | Readiness check — returns 200 only if PostgreSQL and Redis are reachable |

```bash
# Quick health check from the server
curl -s http://localhost:3000/api/health | python3 -m json.tool
curl -s http://localhost:3000/api/ready | python3 -m json.tool
```

---

## Log Locations

Logs use structured JSON format (pino). In Docker:

```bash
# Tail live logs
docker compose -f docker-compose.prod.yml logs -f backend

# Last 100 lines
docker compose -f docker-compose.prod.yml logs --tail=100 backend

# Filter for errors only
docker compose -f docker-compose.prod.yml logs backend | grep '"level":50'
```

Log levels: 10=trace, 20=debug, 30=info, 40=warn, 50=error, 60=fatal.

---

## Common Issues

### 1. Backend fails to start: "Missing required env var"

**Cause**: A required environment variable is not set.

**Fix**: Check `backend/.env.production` against `docs/ENVIRONMENT_VARIABLES.md`. Every `Required: Yes` variable must have a value.

```bash
docker compose -f docker-compose.prod.yml logs backend | head -30
```

---

### 2. `/api/ready` returns `{"status":"unavailable","checks":{"database":"down"}}`

**Cause**: Backend cannot connect to PostgreSQL.

**Diagnosis**:
```bash
# Check postgres container is running and healthy
docker compose -f docker-compose.prod.yml ps postgres

# Try connecting manually
docker exec recruitflow-postgres-prod psql -U postgres -d recruitment -c "SELECT 1;"
```

**Fix**: Verify `DATABASE_URL` in `backend/.env.production` matches the postgres container's credentials.

---

### 3. `/api/ready` returns `{"checks":{"redis":"down"}}`

**Cause**: Backend cannot connect to Redis.

**Diagnosis**:
```bash
docker compose -f docker-compose.prod.yml ps redis
docker exec recruitflow-redis-prod redis-cli -a "$REDIS_PASSWORD" ping
```

**Fix**: Verify `REDIS_URL` includes the correct password and hostname.

---

### 4. Integration endpoints return 503

**Cause**: `INTEGRATION_API_KEY` is not set in `backend/.env.production`.

**Fix**:
```bash
# Generate a key
openssl rand -hex 32
# Add to backend/.env.production:
# INTEGRATION_API_KEY=<generated-key>
# Restart:
docker compose -f docker-compose.prod.yml restart backend
```

---

### 5. Microsoft OAuth callback fails: redirect_uri_mismatch

**Cause**: `MICROSOFT_REDIRECT_URI` does not exactly match the redirect URI registered in Entra ID.

**Fix**: Update the redirect URI in Entra ID → App registrations → Authentication to match the value in `MICROSOFT_REDIRECT_URI`.

---

### 6. CV emails are received but no candidates are created

**Diagnosis steps**:
```bash
# Check BullMQ queue stats
docker exec recruitflow-backend-prod node -e "
const { Queue } = require('bullmq');
const { createClient } = require('ioredis');
const r = new (require('ioredis'))(process.env.REDIS_URL);
const q = new Queue('email-processing', { connection: r });
q.getJobCounts().then(c => { console.log(JSON.stringify(c)); r.quit(); });
"

# Check for failed jobs
# (or use the application's /api/emails endpoint to see unprocessed messages)
```

Common causes:
- Attachment is not PDF or DOCX → rejected with `unsupported_format`
- Document content fails CV verification → status `needs_review`
- Duplicate candidate detected (same email/phone) → updates existing, no new record
- Microsoft token expired → re-authorize in the admin dashboard

---

### 7. Scanned PDF OCR fails

**Cause**: Tesseract binary is not installed in the container.

**Fix**: Rebuild the Docker image — the `Dockerfile` now includes `apk add tesseract-ocr tesseract-ocr-data-eng`.

```bash
docker compose -f docker-compose.prod.yml up -d --build backend
```

---

### 8. Excel sync fails: Graph API 400/403

**Cause**: Either the workbook drive item ID is wrong, or the OAuth token lacks `Files.ReadWrite.All`.

**Fix**:
1. Verify the workbook drive item ID in the database (`SELECT "driveItemId" FROM "ExcelWorkbook" LIMIT 1;`).
2. Re-authorize with correct Graph permissions (see `docs/MICROSOFT_365_SETUP.md`).

---

## Queue Inspection

```bash
# View pending, active, and failed job counts
curl -s http://localhost:3000/api/health | python3 -m json.tool

# BullMQ dashboard (if installed separately)
# See: https://github.com/felixmosh/bull-board
```

---

## Database Maintenance

```bash
# Active candidate count
docker exec recruitflow-postgres-prod \
  psql -U postgres recruitment -c 'SELECT COUNT(*) FROM "Candidate" WHERE "deletedAt" IS NULL;'

# Soft-deleted candidate count
docker exec recruitflow-postgres-prod \
  psql -U postgres recruitment -c 'SELECT COUNT(*) FROM "Candidate" WHERE "deletedAt" IS NOT NULL;'

# Check applied migrations
docker exec recruitflow-backend-prod npx prisma migrate status
```

---

## Restart Procedures

```bash
# Restart only the backend (preserves DB and Redis data)
docker compose -f docker-compose.prod.yml restart backend

# Full restart
docker compose -f docker-compose.prod.yml down
docker compose -f docker-compose.prod.yml up -d

# View container resource usage
docker stats recruitflow-backend-prod recruitflow-postgres-prod recruitflow-redis-prod
```
