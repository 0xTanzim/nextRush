import { createApp as createBareApp, createGuard } from '@nextrush/core';
import { registerCompiler } from '@nextrush/core/compiler';
import { HOST_INSPECTION_PORT } from '@nextrush/http-codec/symbols';
import { StageEffects } from '@nextrush/stage-meta';
import { describe, expect, it } from 'vitest';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import {
  buildApplicationModel,
  canonicalJson,
  doctor,
  matrix,
  trace,
} from '../index';

registerCompiler();

function createTestApp() {
  return createBareApp({ router: createCompilableTestRouter() });
}

describe('AX hardening: redaction honesty, matrix parity, canonicalJson, and prefix safety', () => {
  it('redacts sensitive JSON body keys and DPoP headers by default unless showSecrets is true', async () => {
    const app = createTestApp();
    app.get('/login', (ctx) => {
      ctx.set('x-api-key', 'hdr-secret');
      ctx.set('dpop', 'proof-jwt');
      ctx.json({ user: 'alice', token: 'body-token-leak', nested: { password: 'pw' } });
    });
    await app.ready();

    const traced = await trace(app, '/login', { method: 'GET' });
    expect(traced.secretsRedacted).toBe(true);
    expect(traced.headers['x-api-key']).toBe('[REDACTED]');
    expect(traced.headers.dpop).toBe('[REDACTED]');
    expect(traced.body).toEqual({
      user: 'alice',
      token: '[REDACTED]',
      nested: { password: '[REDACTED]' },
    });

    const unredacted = await trace(app, '/login', { method: 'GET', showSecrets: true });
    expect(unredacted.secretsRedacted).toBe(false);
    expect(unredacted.body).toEqual({
      user: 'alice',
      token: 'body-token-leak',
      nested: { password: 'pw' },
    });
  });

  it('strips forbidden prototype keys in canonicalJson()', () => {
    const obj: Record<string, unknown> = { a: 2 };
    Object.defineProperty(obj, '__proto__', { value: { x: 1 }, enumerable: true });
    Object.defineProperty(obj, 'constructor', { value: 'evil', enumerable: true });
    expect(canonicalJson(obj)).toBe('{"a":2}');
  });

  it('marks static security-analyzer findings as inferred rather than runtime observed', async () => {
    const app = createTestApp();
    app.post('/unsafe', (ctx) => {
      ctx.json({ ok: true });
    });
    await app.ready();

    const report = doctor(app, { profile: 'strict-api' });
    const secChecks = report.checks.filter((c) => c.code.startsWith('NR_SEC_'));
    expect(secChecks.length).toBeGreaterThan(0);
    for (const check of secChecks) {
      expect(check.state).toBe('inferred');
    }
  });

  it('uses segment-safe scope filtering, flags wildcard mutations, and respects authPolicy in matrix()', async () => {
    const app = createTestApp();
    const authn = createGuard((ctx) => Boolean(ctx.get('x-user')), {
      name: 'authn',
      effects: StageEffects.ENFORCES_AUTHN,
    });
    const policyHandler = Object.assign(
      (ctx: { json: (body: unknown) => void }) => ctx.json({ ok: true }),
      { authPolicy: 'authenticated' as const },
    );
    app.get('/api/items', authn, (ctx) => ctx.json([]));
    app.get('/api-v2/items', (ctx) => ctx.json([]));
    app.all('/wildcard', (ctx) => ctx.json({ ok: true }));
    app.post('/pipe|path', (ctx) => ctx.json({ ok: true }));
    app.post('/policy-only', policyHandler);
    await app.ready();

    const scoped = matrix(app, { scope: '/api' });
    expect(scoped.rows.map((r) => r.path)).toEqual(['/api/items']);

    const full = matrix(app, { format: 'markdown' });
    const wildcardRow = full.rows.find((r) => r.path === '/wildcard');
    expect(wildcardRow).toBeDefined();
    expect(full.summary.unauthenticatedMutations).toBeGreaterThanOrEqual(2);
    expect(full.markdown).toContain('/pipe\\|path');

    const model = buildApplicationModel(app, { fresh: true });
    expect(model.routes.length).toBeGreaterThan(0);
  });

  it('marks trace() as degraded when HOST_INSPECTION_PORT is unavailable', async () => {
    const app = createTestApp();
    app.get('/ping', (ctx) => ctx.json({ ok: true }));
    await app.ready();

    const plainApp = Object.create(app) as Record<symbol, unknown>;
    Object.defineProperty(plainApp, HOST_INSPECTION_PORT, {
      value: undefined,
      configurable: true,
    });
    const traced = await trace(plainApp as unknown as Parameters<typeof trace>[0], '/ping', { method: 'GET' });
    expect(traced.status).toBe(200);
    expect(traced.hops).toEqual([]);
    expect(traced.traceMode).toBe('fetch-only');
  });
});
