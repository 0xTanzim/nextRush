import { afterEach, describe, expect, it } from 'vitest';
import { testRequest } from '@nextrush/testing';
import { batch, createReceipt, trace, withOverrides } from 'nextrush/ax';
import { createSandboxApp, type SandboxRuntime } from '../app.js';

describe('ax-sandbox: functional, streaming, security, concurrency & telemetry flows', () => {
  const cleanups: SandboxRuntime[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const rt = cleanups.pop()!;
      await rt.registered.shutdown();
      await rt.observeHandle?.shutdown();
    }
  });

  async function boot(opts?: { environment?: 'development' | 'production'; enableTelemetry?: boolean }): Promise<SandboxRuntime> {
    const rt = await createSandboxApp(opts);
    cleanups.push(rt);
    return rt;
  }

  it('executes nested functional mounts, groups, middleware ordering, and class controllers end to end', async () => {
    const { app, auditStore } = await boot();

    const health = await testRequest(app, '/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, service: 'ax-sandbox', environment: 'development' });

    const listRes = await testRequest(app, '/api/v1/orders?minQty=3');
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get('x-orders-intercepted')).toBe('1');
    const listBody = (await listRes.json()) as { correlationId: string; orders: { id: string }[] };
    expect(listBody.orders.map((o) => o.id)).toEqual(['ord-2']);
    expect(auditStore.events.some((e) => e.action === 'orders.list')).toBe(true);

    const missingOrder = await testRequest(app, '/api/v1/orders/ord-999');
    expect(missingOrder.status).toBe(404);
    expect(await missingOrder.json()).toMatchObject({
      schema: 'nextrush.error.v1',
      code: 'ORDER_NOT_FOUND',
      handledBy: 'OrderDomainFilter',
    });
  });

  it('enforces validation (400), auth (401), admin/controller guards (403), 404, and 405 accurately', async () => {
    const { app } = await boot();

    const badTask = await testRequest(app, '/api/v1/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'a', priority: 'urgent' }),
    });
    expect(badTask.status).toBe(400);

    const goodTask = await testRequest(app, '/api/v1/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Ship Wave 8', priority: 'high' }),
    });
    expect(goodTask.status).toBe(201);
    expect(await goodTask.json()).toEqual({
      created: true,
      task: { title: 'Ship Wave 8', priority: 'high' },
    });

    const malformedJson = await testRequest(app, '/api/v1/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{ broken json',
    });
    expect(malformedJson.status).toBe(400);

    const noAuth = await trace(app, '/api/v1/admin/metrics');
    expect(noAuth.status).toBe(401);
    expect(noAuth.attribution?.category).toBe('AUTH_401_403');

    const nonAdmin = await trace(app, '/api/v1/admin/metrics', {
      headers: { authorization: 'Bearer valid-token' },
    });
    expect(nonAdmin.status).toBe(403);
    expect(nonAdmin.attribution?.category).toBe('AUTH_401_403');
    expect(nonAdmin.secretsRedacted).toBe(true);

    const forbiddenOrderWrite = await testRequest(app, '/api/v1/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sku: 'SKU-1', quantity: 2 }),
    });
    expect(forbiddenOrderWrite.status).toBe(403);

    const invalidOrderWrite = await testRequest(app, '/api/v1/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-order-write': 'allow' },
      body: JSON.stringify({ sku: 'x', quantity: 0 }),
    });
    expect(invalidOrderWrite.status).toBe(400);

    const createdOrder = await testRequest(app, '/api/v1/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-order-write': 'allow' },
      body: JSON.stringify({ sku: 'SKU-NEW', quantity: 4 }),
    });
    expect(createdOrder.status).toBe(201);
    expect(await createdOrder.json()).toMatchObject({ sku: 'SKU-NEW', quantity: 4 });

    const notFound = await trace(app, '/api/v1/does-not-exist');
    expect(notFound.status).toBe(404);
    expect(notFound.attribution?.category).toBe('ROUTING_404_405');

    const wrongMethod = await trace(app, '/api/v1/tasks', { method: 'DELETE' });
    expect([404, 405]).toContain(wrongMethod.status);
    expect(wrongMethod.attribution?.category).toBe('ROUTING_404_405');
  });

  it('streams SSE and NDJSON with bounded capture and truncation metadata in trace()', async () => {
    const { app } = await boot();

    const sse = await trace(app, '/api/v1/events');
    expect(sse.status).toBe(200);
    expect(sse.streaming).toBe(true);
    expect(sse.eventsCaptured).toBeGreaterThanOrEqual(2);
    expect(String(sse.body)).toContain('event: order');

    const ndjson = await trace(app, '/api/v1/stream/items');
    expect(ndjson.status).toBe(200);
    expect(ndjson.streaming).toBe(true);
    expect(ndjson.eventsCaptured).toBe(3);

    const truncated = await trace(app, '/api/v1/stream/items', { maxBytes: 12 });
    expect(truncated.truncated).toBe(true);
    expect(truncated.originalBytes).toBeGreaterThan(12);
  });

  it('propagates overridesUsed across withOverrides -> trace, batch, and createReceipt', async () => {
    const { app } = await boot();
    const adminApp = withOverrides(app, {
      headers: { authorization: 'Bearer admin-token', 'x-role': 'admin' },
    });

    const tr = await trace(adminApp, '/api/v1/admin/metrics');
    expect(tr.status).toBe(200);
    expect(tr.overridesUsed).toBe(true);
    expect(tr.secretsRedacted).toBe(true);
    expect(tr.body).toMatchObject({ principal: 'admin', ok: true });

    const run = await batch(adminApp, [
      { method: 'GET', path: '/api/v1/admin/metrics', expect: { status: 200 } },
      { method: 'POST', path: '/api/v1/admin/purge', expect: { status: 200, body: { purged: true, principal: 'admin' } } },
    ]);
    expect(run.ok).toBe(true);
    expect(run.overridesUsed).toBe(true);
    expect(run.summary).toEqual({ total: 2, passed: 2, failed: 0 });

    const receipt = createReceipt(adminApp, [{ id: 'batch', status: 'PASS' }]);
    expect(receipt.ok).toBe(true);
    expect(receipt.overridesUsed).toBe(true);
  });

  it('fails closed on production 5xx without leaking internal IP while populating agent-report.v2 reproStub', async () => {
    const { app, observeHandle } = await boot({ environment: 'production', enableTelemetry: true });

    const res = await testRequest(app, '/api/v1/boom');
    expect(res.status).toBe(500);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.schema).toBe('nextrush.error.v1');
    expect(JSON.stringify(body)).not.toContain('10.0.0.42');
    expect(JSON.stringify(body)).not.toContain('connection refused');

    const report = observeHandle!.toAgentReport();
    expect(report.schema).toBe('nextrush.agent-report.v2');
    expect(report.errors.length).toBeGreaterThanOrEqual(1);
    const group = report.errors.find((e) => e.code === 'SANDBOX_DB_DOWN');
    expect(group).toBeDefined();
    expect(group?.reproStub).toMatchObject({
      method: 'GET',
      path: '/api/v1/boom',
    });
  });

  it('isolates request-scoped DI across 30 concurrent non-monotonic requests and disposes every scope', async () => {
    const { app, auditStore } = await boot();
    const beforeDisposals = auditStore.requestDisposals;

    const delays = Array.from({ length: 30 }, (_, i) => ((30 - i) % 7) * 3);
    const responses = await Promise.all(
      delays.map((delayMs) => testRequest(app, `/api/v1/orders?delayMs=${String(delayMs)}`)),
    );

    const correlationIds = new Set<string>();
    for (const res of responses) {
      expect(res.status).toBe(200);
      const data = (await res.json()) as { correlationId: string; orders: unknown[] };
      correlationIds.add(data.correlationId);
    }

    expect(correlationIds.size).toBe(30);
    expect(auditStore.requestDisposals - beforeDisposals).toBe(30);
  });

  it('rejects prototype pollution payloads safely without mutating Object.prototype', async () => {
    const { app } = await boot();

    const smuggledRes = await testRequest(app, '/api/v1/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"title":"Safe Task","\\u005f_proto_\\u005f":{"polluted":true}}',
    });
    expect(smuggledRes.status).toBe(400);

    const urlEncRes = await testRequest(app, '/api/v1/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: '__proto__[polluted]=true&title=Safe',
    });
    expect(urlEncRes.status).toBe(400);

    const literalRes = await testRequest(app, '/api/v1/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"title":"Safe Task","__proto__":{"polluted":true}}',
    });
    expect(literalRes.status).toBe(400);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
