import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import * as crypto from 'crypto';

const prisma = new PrismaClient();

describe('ProcessingJob Model & Creation', () => {
  const testJobIds: string[] = [];

  afterAll(async () => {
    // Cleanup test jobs
    for (const jobId of testJobIds) {
      await prisma.processingJob.deleteMany({
        where: { id: jobId }
      }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  it('should create ProcessingJob with required id field', async () => {
    const jobId = `job-test-${crypto.randomUUID()}`;
    testJobIds.push(jobId);

    const job = await prisma.processingJob.create({
      data: {
        id: jobId,
        type: 'email_ingest',
        status: 'queued',
        related: 'Test email subject',
        attempts: 0,
        updatedAt: new Date(),
      }
    });

    expect(job.id).toBe(jobId);
    expect(job.type).toBe('email_ingest');
    expect(job.status).toBe('queued');
    expect(job.attempts).toBe(0);
  });

  it('should fail to create ProcessingJob without id', async () => {
    try {
      // @ts-expect-error - Testing missing required field
      const result = await prisma.processingJob.create({
        data: {
          type: 'email_ingest',
          status: 'queued',
          related: 'Test',
          updatedAt: new Date(),
        }
      });
      expect.fail('Should have thrown validation error');
    } catch (err: any) {
      expect(err.message).toContain('Argument `id` is missing');
    }
  });

  it('should handle job status transitions', async () => {
    const jobId = `job-status-${crypto.randomUUID()}`;
    testJobIds.push(jobId);

    // Create in queued state
    let job = await prisma.processingJob.create({
      data: {
        id: jobId,
        type: 'email_ingest',
        status: 'queued',
        related: 'Status test',
        updatedAt: new Date(),
      }
    });
    expect(job.status).toBe('queued');

    // Transition to processing
    job = await prisma.processingJob.update({
      where: { id: jobId },
      data: {
        status: 'processing',
        startedAt: new Date(),
        attempts: 1,
      }
    });
    expect(job.status).toBe('processing');
    expect(job.startedAt).toBeDefined();

    // Transition to completed
    job = await prisma.processingJob.update({
      where: { id: jobId },
      data: {
        status: 'completed',
        completedAt: new Date(),
      }
    });
    expect(job.status).toBe('completed');
    expect(job.completedAt).toBeDefined();
  });

  it('should handle job retry logic', async () => {
    const jobId = `job-retry-${crypto.randomUUID()}`;
    testJobIds.push(jobId);

    // Create job
    let job = await prisma.processingJob.create({
      data: {
        id: jobId,
        type: 'email_ingest',
        status: 'failed',
        related: 'Retry test',
        attempts: 1,
        lastError: 'Network timeout',
        updatedAt: new Date(),
      }
    });
    expect(job.status).toBe('failed');
    expect(job.attempts).toBe(1);

    // Schedule retry
    const retryTime = new Date(Date.now() + 60000);
    job = await prisma.processingJob.update({
      where: { id: jobId },
      data: {
        status: 'queued',
        attempts: 2,
        nextRetryAt: retryTime,
      }
    });
    expect(job.attempts).toBe(2);
    expect(job.nextRetryAt).toEqual(retryTime);
  });

  it('should handle multiple jobs with different types', async () => {
    const baseId = crypto.randomUUID();
    
    // Create first job
    const job1Id = `job-${baseId}-1`;
    testJobIds.push(job1Id);
    
    const job1 = await prisma.processingJob.create({
      data: {
        id: job1Id,
        type: 'email_ingest',
        status: 'completed',
        related: 'First processing',
        updatedAt: new Date(),
      }
    });
    expect(job1.type).toBe('email_ingest');

    // Create second job with different type
    const job2Id = `job-${baseId}-2`;
    testJobIds.push(job2Id);
    
    const job2 = await prisma.processingJob.create({
      data: {
        id: job2Id,
        type: 'field_extraction',
        status: 'queued',
        related: 'Second processing',
        updatedAt: new Date(),
      }
    });
    expect(job2.type).toBe('field_extraction');

    // Verify both exist with their respective types
    const job1Check = await prisma.processingJob.findUnique({
      where: { id: job1Id }
    });
    const job2Check = await prisma.processingJob.findUnique({
      where: { id: job2Id }
    });
    expect(job1Check?.type).toBe('email_ingest');
    expect(job2Check?.type).toBe('field_extraction');
  });

  it('should enforce unique id constraint', async () => {
    const jobId = `job-unique-${crypto.randomUUID()}`;
    testJobIds.push(jobId);

    // Create first job with this id
    await prisma.processingJob.create({
      data: {
        id: jobId,
        type: 'email_ingest',
        status: 'queued',
        related: 'Test unique',
        updatedAt: new Date(),
      }
    });

    // Try to create second job with same id - should fail due to unique constraint
    try {
      await prisma.processingJob.create({
        data: {
          id: jobId, // This should violate unique constraint
          type: 'email_ingest',
          status: 'queued',
          related: 'Test unique 2',
          updatedAt: new Date(),
        }
      });
      expect.fail('Should have thrown unique constraint violation');
    } catch (err: any) {
      expect(err.message).toContain('Unique constraint failed');
    }
  });

  it('should track job creation timestamps', async () => {
    const jobId = `job-time-${crypto.randomUUID()}`;
    testJobIds.push(jobId);

    const before = new Date();
    const job = await prisma.processingJob.create({
      data: {
        id: jobId,
        type: 'email_ingest',
        status: 'queued',
        related: 'Time test',
        updatedAt: new Date(),
      }
    });
    const after = new Date();

    expect(job.createdAt).toBeInstanceOf(Date);
    expect(job.createdAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(job.createdAt.getTime()).toBeLessThanOrEqual(after.getTime());
  });
});
