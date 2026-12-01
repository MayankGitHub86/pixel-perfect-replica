# RecruitFlow — Production Deployment Guide

This guide covers building, deploying, and verifying the RecruitFlow application stack using Docker Compose on a Linux server.

---

## Architecture

```
Internet
   │
   ▼
[Reverse Proxy: nginx/Caddy] ← TLS termination, HTTPS
   │                   │
   ▼                   ▼
Backend :3000     Frontend (static files served by proxy)
   │
   ├─► PostgreSQL :5432 (127.0.0.1 only)
   └─► Redis       :6379 (127.0.0.1 only)
```

- **Backend**: Node.js 22 / Express + in-process BullMQ workers, runs in Docker as non-root `appuser`
- **Migrate**: One-time `prisma migrate deploy` container that runs before `backend` starts (`condition: service_completed_successfully`)
- **PostgreSQL**: Postgres 16, data persisted in Docker volume `pgdata_prod`
- **Redis**: Redis 7 with AOF persistence and `--maxmemory-policy noeviction`, in Docker volume `redisdata_prod`

> [!IMPORTANT]
> **Worker Deployment & Scaling**: BullMQ workers (`email-processing` concurrency 3, `excel-sync` concurrency 1) and the 60-second Outlook polling scheduler currently run **in-process** inside `backend` (`server.ts` imports `./lib/queue`).
> - **Single-instance deployment** (current `docker-compose.prod.yml`): Safe and verified — one API + worker process handles HTTP requests, polling, and background jobs cleanly.
> - **Multi-replica API scaling**: Do **not** scale `backend` to `replicas > 1` with the current combined entrypoint without separating the worker/scheduler, as each replica would start its own 60-second Outlook polling timer and `excel-sync` worker. If independent API/worker scaling is needed, split `queue.ts` + the polling scheduler into a dedicated `worker` service using the same Docker image.
- **Frontend**: Static build served by the reverse proxy (nginx/Caddy)

---

## Pre-Deployment Checklist

Before running any Docker commands:

- [ ] Server OS: Ubuntu 22.04 LTS or Debian 12 (recommended)
- [ ] Docker Engine 24+ and Docker Compose v2 installed
- [ ] Domain name pointing to the server IP (A record propagated)
- [ ] SSL certificate obtained (via Let's Encrypt / Certbot or Caddy auto-TLS)
- [ ] `backend/.env.production` created from `backend/.env.example` with all real values
- [ ] Microsoft 365 Entra app registered (see `docs/MICROSOFT_365_SETUP.md`)
- [ ] `TOKEN_ENCRYPTION_KEY` generated: `openssl rand -base64 32`
- [ ] `INTEGRATION_API_KEY` generated: `openssl rand -hex 32`
- [ ] `DB_PASSWORD` and `REDIS_PASSWORD` set to strong random strings

---

## Step 1 — Clone and Configure

```bash
git clone <your-repo-url> /opt/recruitflow
cd /opt/recruitflow
```

Create environment file:

```bash
cp backend/.env.example backend/.env.production
nano backend/.env.production   # Fill in all required values
```

---

## Step 2 — Build and Start

```bash
# Build images and start all services in the background
docker compose -f docker-compose.prod.yml up -d --build

# Check all services are running and healthy
docker compose -f docker-compose.prod.yml ps

# Tail logs to confirm startup
docker compose -f docker-compose.prod.yml logs -f backend
```

Expected output includes:
```
Recruitment backend service started successfully with background workers and scheduler
```

---

## Step 3 — Verify Database Migrations

Migrations are run automatically by the dedicated one-time `migrate` service (`npx prisma migrate deploy`) before `backend` starts. If migrations fail, `backend` does not start. Verify status:

```bash
docker compose -f docker-compose.prod.yml exec backend \
  npx prisma migrate status
```

All migrations should show **Applied**.

---

## Step 4 — Build and Deploy Frontend

```bash
# On your build machine (not necessarily the server):
cd /opt/recruitflow/frontend
VITE_API_BASE_URL=https://api.recruitflow.yourcompany.com npm run build

# Copy the dist/ directory to the server
rsync -az dist/ user@yourserver:/opt/recruitflow/frontend-dist/
```

Configure nginx or Caddy to serve `/opt/recruitflow/frontend-dist/` and proxy `/api/` to `http://127.0.0.1:3000`.

---

## Step 5 — Verify Health

```bash
# Backend health check
curl https://api.recruitflow.yourcompany.com/api/health
# Expected: { "status": "ok", ... }

# Backend readiness check (DB + Redis)
curl https://api.recruitflow.yourcompany.com/api/ready
# Expected: { "status": "ready", "checks": { "database": "up", "redis": "up" } }
```

---

## Step 6 — Initial Microsoft 365 OAuth Setup

1. Open `https://recruitflow.yourcompany.com` in a browser.
2. Navigate to **Settings → Integrations**.
3. Click **Connect Microsoft 365** and complete the OAuth flow with the recruitment mailbox account.
4. Confirm the status shows **Connected**.

---

## Authentication Boundary (Staging & Production)

> [!CAUTION]
> RecruitFlow currently has **no built-in user login, session, or JWT RBAC middleware** on frontend routes or recruiter-facing `/api/*` endpoints. **Never** expose the application directly to the public internet without an external authentication layer.

### Recommended Architecture: Entra ID Easy Auth or OIDC Reverse Proxy (e.g. oauth2-proxy + nginx/Caddy)

1. **Bind internal ports to `127.0.0.1` only** (`docker-compose.prod.yml` binds `3000`, `5432`, `6379` to `127.0.0.1`).
2. **Require OIDC / Entra ID authentication** at the reverse proxy for all frontend routes and recruiter-facing `/api/*` routes, restricted to an approved **Entra ID Staging Tester Security Group**.
3. **Exempt only the OAuth callback** (`/api/integrations/microsoft/callback`) if Microsoft redirects directly, OR let the authenticated browser session carry the OIDC cookie through the callback (PKCE + `OAuthState` + `HttpOnly` `oauth_state` cookie remain enforced by the backend).
4. **Strip untrusted client identity headers** at the proxy before forwarding to `127.0.0.1:3000`:
   ```nginx
   proxy_set_header X-User "";
   proxy_set_header X-Email "";
   proxy_set_header X-Forwarded-User "";
   ```
5. **Keep `INTEGRATION_API_KEY` server-side only** for `POST /api/integrations/microsoft/sync` (never in `VITE_*` variables or browser requests).
6. **Staging Verification**: Test with one user in the approved Entra tester group (must succeed) and one authenticated company user *outside* the tester group (must receive `403 Forbidden` at the proxy).
7. **Production Note**: Production recruiter role/permission enforcement is still required unless the corporate SSO/group authorization layer enforces those roles.

#### Example `oauth2-proxy` Configuration (Entra ID)

```ini
provider = "entra-id"
oidc_issuer_url = "https://login.microsoftonline.com/<MICROSOFT_TENANT_ID>/v2.0"
client_id = "<PROXY_ENTRA_CLIENT_ID>"
client_secret = "<PROXY_ENTRA_CLIENT_SECRET>"
redirect_url = "https://recruitflow.yourcompany.com/oauth2/callback"
allowed_groups = ["<ENTRA_STAGING_TESTER_GROUP_OBJECT_ID>"]
upstreams = ["http://127.0.0.1:3000"]
http_address = "127.0.0.1:4180"
email_domains = ["*"]
pass_user_headers = true
set_xauthrequest = true
```

---

## Reverse Proxy Sample (nginx)

```nginx
server {
    listen 80;
    server_name recruitflow.yourcompany.com api.recruitflow.yourcompany.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name recruitflow.yourcompany.com;
    root /opt/recruitflow/frontend-dist;
    index index.html;

    ssl_certificate /etc/letsencrypt/live/recruitflow.yourcompany.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/recruitflow.yourcompany.com/privkey.pem;

    location / {
        try_files $uri $uri/ /index.html;
    }
}

server {
    listen 443 ssl http2;
    server_name api.recruitflow.yourcompany.com;

    ssl_certificate /etc/letsencrypt/live/api.recruitflow.yourcompany.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.recruitflow.yourcompany.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 60s;
        proxy_read_timeout 120s;
    }
}
```

---

## Updating the Application

```bash
cd /opt/recruitflow
git pull origin main
docker compose -f docker-compose.prod.yml up -d --build
# Prisma migrations run automatically on startup
```

---

## Rolling Back

```bash
# Roll back to previous image (if you tagged images)
docker compose -f docker-compose.prod.yml down
git checkout <previous-tag>
docker compose -f docker-compose.prod.yml up -d --build
```

> [!WARNING]
> If the new version added database migrations, rolling back requires also reverting the database. See `docs/DATABASE_BACKUP_AND_RESTORE.md` for restore procedures.
