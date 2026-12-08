import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InMemoryCacheAdapter, InMemoryRateLimiter } from '@spire-ts/core';
import { BearerJwtAuthAdapter, JwtService } from '@spire-ts/auth';
import { LocalStorageAdapter } from '@spire-ts/storage';
import { InMemoryQueueDriver } from '@spire-ts/queues';
import { SqliteTransactionManager } from '@spire-ts/data';
import {
  runAuthAdapterConformance,
  runCacheAdapterConformance,
  runQueueDriverConformance,
  runRateLimiterConformance,
  runStorageAdapterConformance,
  runTransactionManagerConformance,
} from '../src/index.js';

describe('@spire-ts/adapter-tests — Built-In Adapter Conformance', () => {
  it('InMemoryCacheAdapter passes CacheAdapter conformance', async () => {
    const report = await runCacheAdapterConformance(() => new InMemoryCacheAdapter());
    assert.equal(report.passed, report.total);
  });

  it('LocalStorageAdapter passes StorageAdapter conformance', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'spire-storage-conf-'));
    const report = await runStorageAdapterConformance(
      () => new LocalStorageAdapter(dir),
      () => rmSync(dir, { recursive: true, force: true }),
    );
    assert.equal(report.passed, report.total);
  });

  it('BearerJwtAuthAdapter passes AuthAdapter conformance', async () => {
    const jwt = new JwtService('conformance-super-secret-key-2026');
    const token = jwt.sign({ userId: 'u_1', role: 'admin' });
    const report = await runAuthAdapterConformance({
      adapter: new BearerJwtAuthAdapter(jwt),
      validHeaders: { authorization: `Bearer ${token}` },
      invalidHeaders: { authorization: 'Bearer invalid.jwt.token' },
    });
    assert.equal(report.passed, report.total);
  });

  it('InMemoryQueueDriver passes QueueDriver conformance', async () => {
    const report = await runQueueDriverConformance(() => new InMemoryQueueDriver());
    assert.equal(report.passed, report.total);
  });

  it('SqliteTransactionManager passes TransactionManager conformance', async () => {
    const manager = new SqliteTransactionManager(':memory:');
    const report = await runTransactionManagerConformance(
      () => manager,
      () => manager.close(),
    );
    assert.equal(report.passed, report.total);
  });

  it('InMemoryRateLimiter passes RateLimiterAdapter conformance', async () => {
    const report = await runRateLimiterConformance(() => new InMemoryRateLimiter());
    assert.equal(report.passed, report.total);
  });
});
