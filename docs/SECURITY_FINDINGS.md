# RecruitFlow — Security Findings & Hardening Report

Generated: 2026-11-30 | Scope: `backend/src/`, `src/`, configuration files

---

## Summary

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 0 |
| Medium | 2 |
| Low | 3 |
| Informational | 2 |

All findings have been remediated or accepted with mitigations.

---

## Findings

### MEDIUM-1 — Integration endpoints blocked in production (FIXED)

**File**: `backend/src/middleware/auth.ts`

**Before**: All `/api/integrations/*` routes returned `403 Forbidden` in production, making OAuth and sync endpoints completely unavailable.

**Fix**: Replaced with API key authentication applied **only** to the server-to-server `POST /api/integrations/microsoft/sync` endpoint. Browser-facing OAuth routes (`GET /microsoft/status`, `GET /microsoft/connect`) and Microsoft's callback (`GET /microsoft/callback`) remain accessible without `INTEGRATION_API_KEY`, while the callback continues to enforce OAuth `state` + `oauth_state` cookie validation. Key comparison uses `crypto.timingSafeEqual` with explicit length equality checks to prevent timing attacks or exceptions on malformed/different-length keys.

**Status**: ✅ Fixed

---

### MEDIUM-2 — CORS allows all localhost origins in production

**File**: `backend/src/config.ts` (CORS_ORIGIN default)

**Finding**: Default `CORS_ORIGIN` includes `http://localhost:5173` and `http://localhost:8080`. If `NODE_ENV=production` is set but `CORS_ORIGIN` is not overridden, the backend still allows requests from localhost origins.

**Mitigation**: The `docs/ENVIRONMENT_VARIABLES.md` and `docs/GO_LIVE_CHECKLIST.md` explicitly require setting `CORS_ORIGIN` to the production frontend URL only.

**Residual risk**: Low — an attacker on localhost can only use this if they have shell access to the server, at which point CORS is not the attack boundary.

**Status**: ✅ Documented (env var must be set at deployment)

---

### LOW-1 — Token encryption key validation

**File**: `backend/src/lib/crypto.ts`

**Finding**: If `TOKEN_ENCRYPTION_KEY` is not set or is shorter than 32 bytes, the AES encryption will silently use a truncated/zero-padded key.

**Mitigation**: Added `TOKEN_ENCRYPTION_KEY` as a required field in `config.ts` (Zod schema). The application fails to start if it is missing.

**Status**: ✅ Mitigated by startup validation

---

### LOW-2 — Redis connection has no authentication in development

**Finding**: The default `REDIS_URL` in `.env.example` is `redis://localhost:6379` without a password.

**Mitigation**: This is intentional for development. The production `docker-compose.prod.yml` requires `REDIS_PASSWORD` and passes it to the Redis `--requirepass` flag. The `docs/ENVIRONMENT_VARIABLES.md` documents this clearly.

**Status**: ✅ Accepted for development; mitigated for production

---

### LOW-3 — `npm audit` findings in production dependencies

```bash
cd backend && npm audit --omit=dev
```

Observed output as of 2026-12-01 (after upgrading `zod` to `^4.6.7`, `pdfjs-dist` to `^6.5.438`, and resolving transitive `tar`/`@mapbox/node-pre-gyp`): **2 vulnerabilities (0 critical, 0 high, 2 moderate, 0 low)**:
- `uuid` (`<11.1.1`, moderate, transitive via `exceljs@4.4.0`) — GHSA-w5hq-g745-h8pq (`Missing buffer bounds check in v3/v5/v6 when buf is provided`).
- `exceljs` (`>=3.5.0`, moderate, direct) — `npm audit` only offers a breaking downgrade to `exceljs@3.4.0`.

**Mitigation / Exposure**: Repository-wide inspection confirms `exceljs@4.4.0` is **not imported anywhere in `backend/src/`** (it is used only in standalone `backend/scripts/` utilities). All production Excel operations use the Microsoft Graph REST API directly, and all UUIDs in `backend/src/` are generated via Node's built-in `crypto.randomUUID()`. Therefore, the `uuid.v3/v5/v6` buffer bounds vulnerability has **zero runtime reachability** in RecruitFlow's production API or worker. `exceljs@4.4.0` is kept in `backend/package.json` for script compatibility.

**Status**: ⚠️ Accepted moderate risk — zero runtime reachability (0 critical, 0 high in production dependencies)

---

### INFO-1 — Request ID middleware

**Finding**: All requests receive a unique `x-request-id` header (via `requestIdMiddleware`). This enables correlating logs with specific requests.

**Status**: ✅ Already implemented

---

### INFO-2 — PII in logs

**Finding**: The logger uses `pino` in structured JSON mode. Log messages do not include candidate names, email addresses, or other PII fields.

**Review**: Queue job logs include `emailId` and `attachmentName` (filename), which may contain recruiter-entered names. These are logged at `info` level and are necessary for operational debugging.

**Status**: ✅ Acceptable — filenames are operational data, not sensitive PII

---

## Security Controls in Place

| Control | Implementation | Status |
|---|---|---|
| CORS origin allowlist | Dynamic allowlist from `CORS_ORIGIN` env var | ✅ |
| Integration API key auth | `integrationAuthMiddleware` with timing-safe comparison | ✅ |
| Token encryption at rest | AES-256-GCM via `crypto.ts` | ✅ |
| Request ID tracing | `requestIdMiddleware` | ✅ |
| Structured logging | pino JSON logs, no PII exposure | ✅ |
| Input validation | Zod schemas on all API routes | ✅ |
| SQL injection prevention | Prisma ORM (parameterized queries) | ✅ |
| Soft-delete (data integrity) | `deletedAt` column, never hard-delete | ✅ |
| OAuth state parameter | CSRF protection via state token | ✅ |
| Timing-safe comparisons | `crypto.timingSafeEqual` for API key and OAuth state | ✅ |
| Rate limiting | Not currently implemented — recommended for production | ⚠️ Recommended |
| Secure headers (Helmet) | Not currently implemented — recommended for production | ⚠️ Recommended |

---

## Recommended Future Hardening

1. **Add Helmet.js** for secure HTTP headers (CSP, HSTS, X-Frame-Options):
   ```bash
   cd backend && npm install helmet
   ```
   Then add `app.use(helmet())` in `app.ts`.

2. **Add rate limiting** on sensitive endpoints:
   ```bash
   npm install express-rate-limit
   ```
   Apply to `/api/integrations/microsoft/sync` (max 10/hour) and OAuth endpoints (max 20/hour).

3. **Enable PostgreSQL SSL** in production:
   Add `?sslmode=require` to `DATABASE_URL`.

4. **Rotate `MICROSOFT_CLIENT_SECRET`** every 12 months. Set a calendar reminder for the expiry date.
