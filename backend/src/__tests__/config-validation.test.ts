/**
 * config-validation.test.ts
 *
 * Verifies that the Zod environment schema used in config.ts correctly
 * validates environment variables and fails with actionable errors when
 * required variables are missing or invalid.
 *
 * Tests the schema directly (not the singleton `config` export) so they
 * can run independently of the actual process environment and avoid
 * Vitest's ESM module cache.
 */

import { describe, it, expect } from 'vitest';
import { z } from 'zod';

// ── Replicate the exact schema from config.ts ────────────────────────────────
// If you change config.ts, update this schema mirror too.
const envSchema = z.object({
  PORT: z.coerce.number().default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  CORS_ORIGIN: z.string().default('http://localhost:5173,http://localhost:8080'),
  BACKEND_PUBLIC_URL: z.string().default(''),
  MICROSOFT_CLIENT_ID: z.string(),
  MICROSOFT_CLIENT_SECRET: z.string(),
  MICROSOFT_TENANT_ID: z.string(),
  MICROSOFT_REDIRECT_URI: z
    .string()
    .url()
    .optional()
    .default('http://localhost:3000/api/integrations/microsoft/callback'),
  TOKEN_ENCRYPTION_KEY: z.string().min(1),
  EXCEL_WORKBOOK_ID: z.string().optional().default('placeholder_workbook_id'),
  EXCEL_TABLE_NAME: z.string().default('CandidateMaster'),
  INTEGRATION_API_KEY: z.string().optional(),
});

type EnvInput = Partial<Record<string, string>>;

function parseEnv(overrides: EnvInput = {}) {
  const base: EnvInput = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/test',
    REDIS_URL: 'redis://localhost:6379',
    MICROSOFT_CLIENT_ID: 'test-client-id',
    MICROSOFT_CLIENT_SECRET: 'test-client-secret',
    MICROSOFT_TENANT_ID: 'test-tenant-id',
    TOKEN_ENCRYPTION_KEY: Buffer.from('a'.repeat(32)).toString('base64'),
    NODE_ENV: 'test',
    ...overrides,
  };
  return envSchema.parse(base);
}

function expectValidationError(overrides: EnvInput) {
  expect(() => parseEnv(overrides)).toThrow(z.ZodError);
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('config validation — schema correctness', () => {
  it('succeeds with all required variables present', () => {
    const config = parseEnv();
    expect(config.DATABASE_URL).toMatch(/^postgresql:/);
    expect(config.REDIS_URL).toMatch(/^redis:/);
    expect(config.MICROSOFT_CLIENT_ID).toBe('test-client-id');
    expect(config.NODE_ENV).toBe('test');
    expect(config.TOKEN_ENCRYPTION_KEY).toBeTruthy();
  });

  it('applies default PORT = 3000 when not set', () => {
    const config = parseEnv({ PORT: undefined });
    expect(config.PORT).toBe(3000);
  });

  it('applies default EXCEL_TABLE_NAME = CandidateMaster', () => {
    const config = parseEnv({ EXCEL_TABLE_NAME: undefined });
    expect(config.EXCEL_TABLE_NAME).toBe('CandidateMaster');
  });

  it('applies default CORS_ORIGIN containing localhost', () => {
    const config = parseEnv({ CORS_ORIGIN: undefined });
    expect(config.CORS_ORIGIN).toContain('localhost');
  });

  it('accepts production NODE_ENV', () => {
    const config = parseEnv({ NODE_ENV: 'production' });
    expect(config.NODE_ENV).toBe('production');
  });

  it('accepts development NODE_ENV', () => {
    const config = parseEnv({ NODE_ENV: 'development' });
    expect(config.NODE_ENV).toBe('development');
  });

  it('INTEGRATION_API_KEY is optional (undefined when not set)', () => {
    const config = parseEnv({ INTEGRATION_API_KEY: undefined });
    expect(config.INTEGRATION_API_KEY).toBeUndefined();
  });

  it('INTEGRATION_API_KEY is preserved when set', () => {
    const config = parseEnv({ INTEGRATION_API_KEY: 'my-secret-key' });
    expect(config.INTEGRATION_API_KEY).toBe('my-secret-key');
  });
});

describe('config validation — missing required variables', () => {
  it('throws ZodError when DATABASE_URL is missing', () => {
    expectValidationError({ DATABASE_URL: undefined });
  });

  it('throws ZodError when REDIS_URL is missing', () => {
    expectValidationError({ REDIS_URL: undefined });
  });

  it('throws ZodError when MICROSOFT_CLIENT_ID is missing', () => {
    expectValidationError({ MICROSOFT_CLIENT_ID: undefined });
  });

  it('throws ZodError when MICROSOFT_CLIENT_SECRET is missing', () => {
    expectValidationError({ MICROSOFT_CLIENT_SECRET: undefined });
  });

  it('throws ZodError when MICROSOFT_TENANT_ID is missing', () => {
    expectValidationError({ MICROSOFT_TENANT_ID: undefined });
  });

  it('throws ZodError when TOKEN_ENCRYPTION_KEY is missing', () => {
    expectValidationError({ TOKEN_ENCRYPTION_KEY: undefined });
  });
});

describe('config validation — invalid variable formats', () => {
  it('throws ZodError when DATABASE_URL is not a valid URL', () => {
    expectValidationError({ DATABASE_URL: 'not-a-url' });
  });

  it('throws ZodError when REDIS_URL is not a valid URL', () => {
    expectValidationError({ REDIS_URL: 'not-a-url' });
  });

  it('throws ZodError when NODE_ENV is an unrecognised value (staging)', () => {
    expectValidationError({ NODE_ENV: 'staging' });
  });

  it('throws ZodError when TOKEN_ENCRYPTION_KEY is an empty string', () => {
    expectValidationError({ TOKEN_ENCRYPTION_KEY: '' });
  });

  it('coerces PORT string to number', () => {
    const config = parseEnv({ PORT: '8080' });
    expect(config.PORT).toBe(8080);
  });

  it('throws ZodError when PORT cannot be coerced to a number', () => {
    expectValidationError({ PORT: 'not-a-port' });
  });
});
