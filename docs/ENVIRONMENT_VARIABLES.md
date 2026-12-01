# RecruitFlow — Environment Variables Reference

All environment variables for the backend service. Copy `backend/.env.example` to `backend/.env.production` and fill in the values marked **Required**.

---

## Server

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | No | `3000` | HTTP port the Express server binds to |
| `NODE_ENV` | No | `development` | Runtime environment: `development`, `production`, or `test` |
| `CORS_ORIGIN` | No | `http://localhost:5173,http://localhost:8080` | Comma-separated list of allowed CORS origins. In production, set to your frontend URL only |
| `BACKEND_PUBLIC_URL` | No | `` (empty) | Public HTTPS URL of the backend, used in Excel hyperlinks. Leave empty in development. Example: `https://api.recruitflow.yourcompany.com` |

---

## Database (PostgreSQL)

| Variable | Required | Default | Description |
|---|---|---|---|
| `DATABASE_URL` | **Yes** | — | PostgreSQL connection string. Format: `postgresql://user:password@host:5432/dbname` |

> [!TIP]
> For production, append `?sslmode=require` to enforce TLS: `postgresql://user:password@host:5432/recruitment?sslmode=require`

---

## Redis (BullMQ)

| Variable | Required | Default | Description |
|---|---|---|---|
| `REDIS_URL` | **Yes** | — | Redis connection string. Format: `redis://[:password@]host:6379` |

> [!TIP]
> For production with Redis AUTH: `redis://:yourpassword@127.0.0.1:6379`

---

## Microsoft Identity / Graph (OAuth)

| Variable | Required | Default | Description |
|---|---|---|---|
| `MICROSOFT_CLIENT_ID` | **Yes** | — | Application (client) ID from Entra app registration |
| `MICROSOFT_CLIENT_SECRET` | **Yes** | — | Client secret from Entra app registration |
| `MICROSOFT_TENANT_ID` | **Yes** | — | Directory (tenant) ID, or `common` for multi-tenant |
| `MICROSOFT_REDIRECT_URI` | No | `http://localhost:3000/api/integrations/microsoft/callback` | OAuth redirect URI — must match exactly what is registered in Entra ID |
| `MICROSOFT_MAILBOX_USER` | No | `` (empty) | Optional shared mailbox email/ID. When set, Graph mail calls target `/users/{MICROSOFT_MAILBOX_USER}/...`; when unset, `/me/...` is used |
| `TOKEN_ENCRYPTION_KEY` | **Yes** | — | 32-byte AES-256 encryption key for storing access/refresh tokens in the database. Base64-encoded. Generate with: `openssl rand -base64 32` |

> [!CAUTION]
> `MICROSOFT_CLIENT_SECRET` and `TOKEN_ENCRYPTION_KEY` must never be committed to version control. Use environment secrets or a secrets manager.

---

## Integration Security

| Variable | Required | Default | Description |
|---|---|---|---|
| `INTEGRATION_API_KEY` | **Yes (production)** | — | Random secret key that protects `/api/integrations/*` routes in production. Not required in development. Generate with: `openssl rand -hex 32` |

---

## Excel Integration

| Variable | Required | Default | Description |
|---|---|---|---|
| `EXCEL_WORKBOOK_ID` | No | `placeholder_workbook_id` | OneDrive drive item ID of the recruiter's Excel workbook. Set during initial setup via the admin dashboard |
| `EXCEL_TABLE_NAME` | No | `CandidateMaster` | Name of the Excel table that RecruitFlow synchronizes candidates into |

---

## Frontend (Vite)

Frontend environment variables must be prefixed with `VITE_` and placed in the root `.env` or `.env.production`:

| Variable | Required | Default | Description |
|---|---|---|---|
| `VITE_API_BASE_URL` | **Yes** | — | Base URL of the backend API. Example: `https://api.recruitflow.yourcompany.com` |

> [!IMPORTANT]
> `VITE_API_BASE_URL` must NOT include a trailing slash. It is used as-is in `src/lib/api/services.ts`.

---

## Generating Secret Keys

```bash
# TOKEN_ENCRYPTION_KEY (32 bytes, base64)
openssl rand -base64 32

# INTEGRATION_API_KEY (32 bytes, hex)
openssl rand -hex 32
```
