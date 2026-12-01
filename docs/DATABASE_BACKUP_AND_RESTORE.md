# RecruitFlow — Database Backup and Restore

This document covers how to back up and restore the PostgreSQL database in both Docker and native deployment environments.

---

## Backup

### Docker Deployment (Recommended)

```bash
# Create a timestamped dump inside the postgres container
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
docker exec recruitflow-postgres-prod \
  pg_dump -U postgres recruitment \
  > backups/recruitflow_${TIMESTAMP}.sql

# Or compressed:
docker exec recruitflow-postgres-prod \
  pg_dump -U postgres -Fc recruitment \
  > backups/recruitflow_${TIMESTAMP}.dump
```

### Automated Daily Backup (cron)

```bash
# Add to crontab (crontab -e)
0 2 * * * docker exec recruitflow-postgres-prod pg_dump -U postgres -Fc recruitment > /opt/recruitflow/backups/daily_$(date +\%Y\%m\%d).dump 2>> /var/log/recruitflow-backup.log
# Keep 30 days of backups
0 3 * * * find /opt/recruitflow/backups -name "daily_*.dump" -mtime +30 -delete
```

### Environment Variables for Backup Scripts

The backup scripts in `backend/src/scripts/` read `DATABASE_URL` from the environment. See `docs/ENVIRONMENT_VARIABLES.md`.

---

## Restore

> [!CAUTION]
> Restoring will overwrite all current data. Always create a fresh backup before restoring.

### From SQL dump

```bash
# Stop the backend first to prevent writes during restore
docker compose -f docker-compose.prod.yml stop backend

# Restore
docker exec -i recruitflow-postgres-prod \
  psql -U postgres recruitment \
  < backups/recruitflow_20240115_020000.sql

# Restart
docker compose -f docker-compose.prod.yml start backend
```

### From compressed dump (-Fc)

```bash
docker exec -i recruitflow-postgres-prod \
  pg_restore -U postgres -d recruitment --clean \
  < backups/recruitflow_20240115_020000.dump
```

---

## Migration Workflow

> [!IMPORTANT]
> Always use `prisma migrate deploy` in production. **Never** use `prisma migrate reset` on a production database — it drops all data.

### Apply migrations after a code update

```bash
# Migrations run automatically on container startup via the Dockerfile CMD.
# To apply manually:
docker exec recruitflow-backend-prod npx prisma migrate deploy

# Verify status:
docker exec recruitflow-backend-prod npx prisma migrate status
```

### Emergency: add a manual migration

If `prisma migrate dev` fails (shadow database unavailable), write the SQL directly:

```bash
# 1. Write migration SQL in a new timestamped file:
# backend/prisma/migrations/YYYYMMDDHHMMSS_description/migration.sql

# 2. Apply directly:
docker exec -i recruitflow-postgres-prod psql -U postgres recruitment \
  < backend/prisma/migrations/20240115000000_add_new_column/migration.sql

# 3. Register in Prisma migration history (marks it as applied):
docker exec recruitflow-backend-prod \
  npx prisma migrate resolve --applied 20240115000000_add_new_column
```

---

## Migration Checksum & Cutover Strategy (`20261130114039_add_document_metadata_and_primary_cv`)

In `prisma@5.22.0`, `20261130114039_add_document_metadata_and_primary_cv` was updated idempotently (`CREATE TABLE IF NOT EXISTS "CandidateDocument"`) because the original committed migration assumed `CandidateDocument` already existed from prior `db push` history.

- **A. New clean staging/production database**: Run `npx prisma migrate deploy` (handled automatically by the `migrate` service in `docker-compose.prod.yml`). All 10 migrations apply in order cleanly.
- **B. Existing database where the modified migration was already applied**: `npx prisma migrate deploy` skips already-recorded migrations by `migration_name` and leaves all data intact.
- **C. Existing database where the original migration was applied**: `npx prisma migrate deploy` (Prisma 5.22.0) skips `20261130114039` by `migration_name` without modifying existing `Candidate` or `CandidateDocument` records, foreign keys, or indexes. **Never** run `prisma migrate dev`, `prisma migrate reset`, or manually edit `_prisma_migrations` on an existing company database.

---

## Verifying Backup Integrity

```bash
# Restore to a test database and query key tables
docker exec recruitflow-postgres-prod createdb -U postgres recruitment_test
docker exec -i recruitflow-postgres-prod \
  pg_restore -U postgres -d recruitment_test \
  < backups/recruitflow_latest.dump
docker exec recruitflow-postgres-prod \
  psql -U postgres recruitment_test \
  -c "SELECT COUNT(*) FROM \"Candidate\" WHERE \"deletedAt\" IS NULL;"
docker exec recruitflow-postgres-prod dropdb -U postgres recruitment_test
```

---

## Disaster Recovery RTO/RPO Targets

| Target | Value |
|---|---|
| Recovery Point Objective (RPO) | ≤ 24 hours (daily automated backup) |
| Recovery Time Objective (RTO) | ≤ 2 hours |

For tighter RPO requirements, configure continuous WAL archiving or use a managed database service (e.g. Azure Database for PostgreSQL) with point-in-time restore.
