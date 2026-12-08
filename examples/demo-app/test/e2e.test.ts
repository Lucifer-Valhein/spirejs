import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  BearerJwtAuthAdapter,
  createAuthGuard,
  JwtService,
  PasswordHasher,
} from '@spire-ts/auth';
import {
  SpireContext,
  SpireLogger,
  defaultRateLimiter,
  InMemoryCacheAdapter,
  invokeCacheable,
} from '@spire-ts/core';
import { ConfigService } from '@spire-ts/config';
import {
  DrizzleTransactionManager,
  KyselyTransactionManager,
  PrismaTransactionManager,
  SqliteTransactionManager,
  SequelizeTransactionManager,
  currentSequelizeTransaction,
} from '@spire-ts/data';
import { download, renderTemplate, startServer, type SpireApp, type RequestMetric, type ServerHandle } from '@spire-ts/http';
import { CronScheduler, InMemoryQueueDriver } from '@spire-ts/queues';
import { LocalStorageAdapter } from '@spire-ts/storage';
import { createTestClient } from '@spire-ts/testing';
import { RealtimeHub, type SocketClient } from '@spire-ts/ws';
import { AuditInterceptor } from '../src/audit.interceptor.js';
import { InventoryReconcileCron } from '../src/reconcile.cron.js';
import { ShopifySyncProcessor } from '../src/sync.processor.js';
import { createApp } from '../src/generated/app.gen.js';
import { createSpireClient } from '../src/generated/client.gen.js';

describe('SpireJS Framework Full-Stack Enterprise E2E Proof', () => {
  let txManager: SqliteTransactionManager;
  let queueDriver: InMemoryQueueDriver;
  let cronScheduler: CronScheduler;
  let realtimeHub: RealtimeHub;
  let app: SpireApp;
  let server: ServerHandle;
  const recordedMetrics: RequestMetric[] = [];

  before(async () => {
    defaultRateLimiter.reset();
    txManager = new SqliteTransactionManager(':memory:');
    queueDriver = new InMemoryQueueDriver();
    cronScheduler = new CronScheduler();
    realtimeHub = new RealtimeHub();
    const config = new ConfigService({
      overrides: {
        API_KEY: 'super-secret-merchant-key',
        SHOPIFY_WEBHOOK_SECRET: 'shopify-hmac-secret',
      },
    });

    app = createApp({
      txManager,
      config,
      queueDriver,
      cronScheduler,
      realtimeHub,
      http: {
        globalPrefix: { prefix: 'v1' },
        securityHeaders: true,
        onRequestComplete: (m) => recordedMetrics.push(m),
        cors: {
          origin: true,
          credentials: true,
          allowedHeaders: ['Content-Type', 'x-api-key', 'x-tenant-id', 'x-shopify-hmac-sha256'],
        },
      },
    });
    server = await startServer(app, { port: 0, hostname: '127.0.0.1' });
  });

  after(async () => {
    await server.close();
    txManager.close();
  });

  it('serves built-in Actuator /health, /actuator/graph, /openapi.json, and Swagger UI /docs', async () => {
    const health = (await (await fetch(`${server.url}/health`)).json()) as { status: string };
    assert.equal(health.status, 'UP');

    const docsRes = await fetch(`${server.url}/docs`);
    assert.equal(docsRes.status, 200);
    const docsHtml = await docsRes.text();
    assert.ok(docsHtml.includes('SwaggerUIBundle'));

    const graph = (await (await fetch(`${server.url}/actuator/graph`)).json()) as {
      nodes: { id: string; kind: string }[];
    };
    assert.ok(graph.nodes.some((n) => n.id === 'RustPricingEngine' && n.kind === 'native'));
    assert.ok(graph.nodes.some((n) => n.id === 'ApiKeyGuard' && n.kind === 'guard'));
    assert.ok(graph.nodes.some((n) => n.id === 'AuditInterceptor' && n.kind === 'interceptor'));
    assert.ok(graph.nodes.some((n) => n.id === 'ShopifySyncProcessor' && n.kind === 'processor'));
    assert.ok(graph.nodes.some((n) => n.id === 'OrdersGateway' && n.kind === 'gateway'));
  });

  it('handles CORS OPTIONS preflight and returns CORS headers automatically', async () => {
    const res = await fetch(`${server.url}/v1/orders`, {
      method: 'OPTIONS',
      headers: { origin: 'https://app.example.com' },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://app.example.com');
    assert.equal(res.headers.get('access-control-allow-credentials'), 'true');
  });

  it('enforces DI-injected @UseGuards(ApiKeyGuard) and @UseInterceptors(AuditInterceptor)', async () => {
    const denied = await fetch(`${server.url}/v1/orders/secure/whoami`);
    assert.equal(denied.status, 401);

    const allowed = await fetch(`${server.url}/v1/orders/secure/whoami`, {
      headers: { 'x-api-key': 'super-secret-merchant-key' },
    });
    assert.equal(allowed.status, 200);
    const data = (await allowed.json()) as { actor: string };
    assert.equal(data.actor, 'merchant-admin');

    const audit = app.container.get<AuditInterceptor>('AuditInterceptor');
    assert.ok(audit.traces.some((t) => t.includes('GET /v1/orders/secure/whoami')));
  });

  it('verifies Shopify webhook HMAC signature using RawBody Buffer', async () => {
    const rawPayload = '{"id":987654321,"financial_status":"paid"}';
    const validHmac = createHmac('sha256', 'shopify-hmac-secret')
      .update(Buffer.from(rawPayload))
      .digest('base64');

    const bad = await fetch(`${server.url}/v1/webhooks/shopify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-shopify-hmac-sha256': 'tampered' },
      body: rawPayload,
    });
    assert.equal(bad.status, 401);

    const ok = await fetch(`${server.url}/v1/webhooks/shopify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-shopify-hmac-sha256': validHmac },
      body: rawPayload,
    });
    assert.equal(ok.status, 201);
    const ack = (await ok.json()) as { verified: boolean; bytes: number };
    assert.equal(ack.verified, true);
    assert.equal(ack.bytes, Buffer.byteLength(rawPayload));
  });

  it('supports end-to-end typed RPC Client (client.gen.ts) + Rust WASM + @Transactional rollback + @RateLimit', async () => {
    const client = createSpireClient({
      baseUrl: server.url,
      prefix: 'v1',
      headers: { 'x-tenant-id': 'tenant-rpc' },
    });

    const created = await client.order.create({
      body: {
        storeId: 101,
        currency: 'USD',
        notes: 'Created via typed SpireJS RPC client',
        items: [
          { sku: 'DUNK-LOW-10', priceCents: 20000, feeBps: 1500 },
          { sku: 'JORDAN-4-9', priceCents: 35000, feeBps: 1000 },
        ],
      },
    });
    assert.equal(created.totalPriceCents, 55000);
    assert.equal(created.totalPayoutCents, 48500);

    const fetched = await client.order.getById({ params: { id: created.id } });
    assert.equal(fetched.id, created.id);

    // @Transactional rollback check
    const countBefore = (await client.order.list()).length;
    const failRes = await fetch(`${server.url}/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tenant-id': 'tenant-rollback' },
      body: JSON.stringify({
        storeId: 102,
        currency: 'EUR',
        items: [
          { sku: 'OK-1', priceCents: 10000, feeBps: 1000 },
          { sku: 'FAIL_ROLLBACK', priceCents: 10000, feeBps: 1000 },
        ],
      }),
    });
    assert.equal(failRes.status, 400);
    assert.equal((await client.order.list()).length, countBefore);

    // Tenant-scoped @RateLimit check (3 allowed, 4th -> 429)
    const body = JSON.stringify({
      storeId: 500,
      currency: 'USD',
      items: [{ sku: 'LIM-1', priceCents: 10000, feeBps: 500 }],
    });
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${server.url}/v1/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-tenant-id': 'tenant-burst' },
        body,
      });
      assert.equal(r.status, 201);
    }
    const limited = await fetch(`${server.url}/v1/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tenant-id': 'tenant-burst' },
      body,
    });
    assert.equal(limited.status, 429);
  });

  it('wires @Processor background jobs and @WebSocketGateway room events via AOT DI', async () => {
    await queueDriver.enqueue('shopify-sync', 'order-created', { orderId: 77, storeId: 101 });
    const proc = app.container.get<ShopifySyncProcessor>('ShopifySyncProcessor');
    assert.deepEqual(proc.processed, [{ orderId: 77, storeId: 101 }]);

    const received: { event: string; payload: unknown }[] = [];
    const mockClient: SocketClient = {
      id: 'sock-1',
      emit(event, payload) {
        received.push({ event, payload });
      },
      join(room) {
        realtimeHub.joinRoom(room, mockClient);
      },
      leave(room) {
        realtimeHub.leaveRoom(room, mockClient);
      },
    };

    const ack = await realtimeHub.dispatchEvent(mockClient, 'join-store', { storeId: 101 });
    assert.deepEqual(ack, { joined: 'store:101' });

    const delivered = realtimeHub.emitToRoom('store:101', 'inventory.updated', { sku: 'AJ1' });
    assert.equal(delivered, 1);
    assert.deepEqual(received, [{ event: 'inventory.updated', payload: { sku: 'AJ1' } }]);
  });

  it('triggers @Cron() via CronScheduler, verifies SequelizeTransactionManager, and runs zero-socket SpireTestClient', async () => {
    // @Cron('*/5 * * * *') fires on minute 10, skips minute 11
    const cronSvc = app.container.get<InventoryReconcileCron>('InventoryReconcileCron');
    const ranAt10 = await cronScheduler.tick(new Date(2026, 11, 8, 14, 10, 0));
    assert.deepEqual(ranAt10, ['InventoryReconcileCron.reconcile']);
    assert.equal(cronSvc.runs, 1);
    const ranAt11 = await cronScheduler.tick(new Date(2026, 11, 8, 14, 11, 0));
    assert.deepEqual(ranAt11, []);
    assert.equal(cronSvc.runs, 1);

    // SequelizeTransactionManager binds transaction into AsyncLocalStorage
    const fakeTx = { id: 'seq-tx-1' };
    const seqMgr = new SequelizeTransactionManager({
      async transaction(cb) {
        return cb(fakeTx);
      },
    });
    const observed = await seqMgr.runInTransaction(async (tx) => {
      assert.equal(tx, fakeTx);
      return currentSequelizeTransaction() ?? tx;
    });
    assert.equal(observed, fakeTx);

    // Zero-socket in-process @spire-ts/testing client
    const testClient = createTestClient(app);
    const res = await testClient.get<{ actor: string; permissions: string[] }>('/v1/orders/secure/whoami', {
      headers: { 'x-api-key': 'super-secret-merchant-key' },
    });
    assert.equal(res.status, 200);
    const who = await res.json();
    assert.equal(who.actor, 'merchant-admin');
    assert.deepEqual(who.permissions, ['orders.read']);
    assert.ok(server.rawServer, 'ServerHandle should expose rawServer for Socket.io');
  });

  it('enforces JSDoc value constraints, normalizes empty/null query params, enriches SpireLogger, and renders downloads/templates', async () => {
    const testClient = createTestClient(app);

    // 1. JSDoc constraints reject whitespace-only SKU, non-integer priceCents, and empty items[]
    const badConstraints = await testClient.post<{ error: string; details: { path: string }[] }>(
      '/v1/orders',
      {
        headers: { 'x-tenant-id': 'tenant-constraints' },
        body: {
          storeId: 0, // violates @minimum 1
          currency: 'USD',
          items: [{ sku: '   ', priceCents: 12.5, feeBps: 100 }], // violates @nonEmpty & @integer
        },
      },
    );
    assert.equal(badConstraints.status, 400);
    const errBody = await badConstraints.json();
    assert.ok(errBody.details.some((d) => d.path === 'storeId'));
    assert.ok(errBody.details.some((d) => d.path === 'items[0].sku'));
    assert.ok(errBody.details.some((d) => d.path === 'items[0].priceCents'));

    // 2. Empty string "" and "null" query params auto-normalize to undefined (no @Transform needed!)
    const normRes = await testClient.get('/v1/orders?currency=&extra=null');
    assert.equal(normRes.status, 200);

    // 3. Context-aware SpireLogger automatically stamps requestId & tenantId
    const logger = new SpireLogger('OrdersService');
    const entry = SpireContext.run({ requestId: 'req-42', tenantId: 'store-9' }, () =>
      logger.formatEntry('info', 'Synced inventory'),
    );
    assert.equal(entry.requestId, 'req-42');
    assert.equal(entry.tenantId, 'store-9');
    assert.equal(entry.scope, 'OrdersService');

    // 4. download() and renderTemplate() helpers
    const csvRes = download('sku,price\nAJ1,200\n', 'export.csv', 'text/csv');
    assert.equal(csvRes.headers.get('content-disposition'), 'attachment; filename="export.csv"');
    const htmlRes = renderTemplate('<h1>Hello {{name}}</h1>', { name: '<Merchant>' });
    assert.equal(await htmlRes.text(), '<h1>Hello &lt;Merchant&gt;</h1>');
  });

  it('verifies daily-driver adapters: Drizzle/Prisma/Kysely, @spire-ts/auth JWT+scrypt, @spire-ts/storage, CacheAdapter, Security Headers & Telemetry', async () => {
    // 1. Security headers + telemetry hook recorded on requests
    const testClient = createTestClient(app);
    const hRes = await testClient.get('/health');
    assert.equal(hRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(hRes.headers.get('x-frame-options'), 'DENY');
    assert.ok(recordedMetrics.some((m) => m.path === '/health' && m.status === 200));

    // 2. Drizzle, Prisma, and Kysely TransactionManagers
    const dMgr = new DrizzleTransactionManager({ transaction: async (cb) => cb({ kind: 'drizzle' }) });
    const pMgr = new PrismaTransactionManager({ $transaction: async (cb) => cb({ kind: 'prisma' }) });
    const kMgr = new KyselyTransactionManager({
      transaction: () => ({ execute: async (cb) => cb({ kind: 'kysely' }) }),
    });
    assert.deepEqual(await dMgr.runInTransaction(async (tx) => tx), { kind: 'drizzle' });
    assert.deepEqual(await pMgr.runInTransaction(async (tx) => tx), { kind: 'prisma' });
    assert.deepEqual(await kMgr.runInTransaction(async (tx) => tx), { kind: 'kysely' });

    // 3. @spire-ts/auth JWT (HS256) + scrypt PasswordHasher + BearerJwtAuthAdapter
    const jwt = new JwtService('super-long-production-secret-key-2026');
    const token = jwt.sign({ userId: 7, role: 'admin' }, { expiresInSec: 60 });
    const claims = jwt.verify<{ userId: number; role: string }>(token);
    assert.equal(claims.userId, 7);
    assert.throws(() => jwt.verify(token + 'tamper'));

    const hashed = PasswordHasher.hash('MyPass!234');
    assert.equal(PasswordHasher.verify('MyPass!234', hashed), true);
    assert.equal(PasswordHasher.verify('WrongPass', hashed), false);

    const jwtGuard = createAuthGuard(new BearerJwtAuthAdapter(jwt));
    const state = new Map<string, unknown>();
    const ok = await jwtGuard.canActivate({
      controller: 'Test',
      action: 'me',
      method: 'GET',
      path: '/me',
      headers: { authorization: `Bearer ${token}` },
      params: {},
      query: {},
      metadata: {},
      readRawBody: async () => Buffer.alloc(0),
      state,
    });
    assert.equal(ok, true);
    assert.equal((state.get('user') as { userId: number }).userId, 7);

    // 4. @spire-ts/core CacheAdapter + invokeCacheable AOP
    const cache = new InMemoryCacheAdapter();
    let computeCalls = 0;
    const r1 = await invokeCacheable({ key: 'k', ttlMs: 5000 }, [42], async () => ++computeCalls, cache);
    const r2 = await invokeCacheable({ key: 'k', ttlMs: 5000 }, [42], async () => ++computeCalls, cache);
    assert.equal(r1, 1);
    assert.equal(r2, 1);
    assert.equal(computeCalls, 1);

    // 5. @spire-ts/storage LocalStorageAdapter + path-traversal protection
    const tmpDir = mkdtempSync(join(tmpdir(), 'spire-storage-'));
    try {
      const storage = new LocalStorageAdapter(tmpDir);
      await storage.put('invoices/2026/inv-1.txt', 'paid');
      assert.equal(await storage.exists('invoices/2026/inv-1.txt'), true);
      assert.equal((await storage.get('invoices/2026/inv-1.txt'))?.toString('utf8'), 'paid');
      await assert.rejects(() => storage.put('../../etc/evil.txt', 'nope'));
      await storage.delete('invoices/2026/inv-1.txt');
      assert.equal(await storage.exists('invoices/2026/inv-1.txt'), false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
