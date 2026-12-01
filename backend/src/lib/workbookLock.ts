// backend/src/lib/workbookLock.ts
// Distributed Redis lock keyed by workbookId so only one writer modifies a workbook at a time.

import { randomUUID } from 'crypto';
import { redis } from './redis';
import { logger } from '../logger';
import { config } from '../config';

const RELEASE_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

const RENEW_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

export interface WorkbookLockOptions {
  ttlMs?: number;
  acquireTimeoutMs?: number;
  retryDelayMs?: number;
}

/**
 * Executes `fn` while holding a distributed Redis lock for `workbookId`.
 * Automatically renews the lease for long-running Graph operations and
 * safely releases via Lua check-and-delete.
 */
export async function withWorkbookLock<T>(
  workbookId: string,
  fn: () => Promise<T>,
  options: WorkbookLockOptions = {}
): Promise<T> {
  if (config.NODE_ENV === 'test' || process.env.VITEST === 'true') {
    return fn();
  }

  const ttlMs = options.ttlMs ?? 60_000;
  const acquireTimeoutMs = options.acquireTimeoutMs ?? 90_000;
  const retryDelayMs = options.retryDelayMs ?? 300;
  const lockKey = `recruitflow:lock:workbook:${workbookId}`;
  const lockToken = randomUUID();
  const deadline = Date.now() + acquireTimeoutMs;

  let acquired = false;
  try {
    if (redis.status !== 'ready' && redis.status !== 'connecting') {
      await redis.connect().catch(() => {});
    }

    while (Date.now() < deadline) {
      const res = await redis.set(lockKey, lockToken, 'PX', ttlMs, 'NX');
      if (res === 'OK') {
        acquired = true;
        break;
      }
      const jitter = Math.floor(Math.random() * 150);
      await new Promise((r) => setTimeout(r, retryDelayMs + jitter));
    }
  } catch (err: any) {
    logger.warn({ workbookId, err: err.message }, 'Redis lock unavailable; proceeding with caution');
    return fn();
  }

  if (!acquired) {
    throw new Error(`Timed out waiting for workbook lock (${workbookId}) after ${acquireTimeoutMs}ms`);
  }

  const renewIntervalMs = Math.max(5_000, Math.floor(ttlMs / 3));
  const renewTimer = setInterval(() => {
    redis.eval(RENEW_LUA, 1, lockKey, lockToken, String(ttlMs)).catch((err) => {
      logger.warn({ workbookId, err: err?.message }, 'Failed to renew workbook lock lease');
    });
  }, renewIntervalMs);

  try {
    return await fn();
  } finally {
    clearInterval(renewTimer);
    try {
      await redis.eval(RELEASE_LUA, 1, lockKey, lockToken);
    } catch (err: any) {
      logger.warn({ workbookId, err: err.message }, 'Failed to release workbook lock cleanly');
    }
  }
}
