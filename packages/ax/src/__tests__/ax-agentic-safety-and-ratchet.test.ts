import { createApp as createBareApp, createGuard } from '@nextrush/core';
import { registerCompiler } from '@nextrush/core/compiler';
import { StageEffects, tagStageEffects } from '@nextrush/stage-meta';
import { describe, expect, it } from 'vitest';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import {
  batch,
  buildApplicationModel,
  diffModels,
  doctor,
  doctorFingerprint,
  matrix,
  trace,
} from '../index';

registerCompiler();

function createTestApp() {
  return createBareApp({ router: createCompilableTestRouter() });
}

function createSampleApp(opts?: {
  extraProtectedRoute?: boolean;
  extraUnprotectedMutation?: boolean;
  withOpaqueGuard?: boolean;
  withSecretBody?: boolean;
}) {
  const app = createTestApp();

  const authn = createGuard((ctx) => ctx.get('x-user') === 'ok', {
    name: 'authGuard',
    effects: StageEffects.ENFORCES_AUTHN,
  });
  const authz = createGuard((ctx) => ctx.get('x-role') === 'admin', {
    name: 'roleGuard',
    effects: StageEffects.ENFORCES_AUTHZ,
  });
  const validator = tagStageEffects(async (_ctx, next) => {
    await next();
  }, StageEffects.VALIDATES_INPUT);

  app.get('/health', (ctx) => {
    ctx.json({ status: 'ok' });
  });

  app.post('/items', authn, authz, validator, (ctx) => {
    ctx.status = 201;
    ctx.json({ id: 'item-1', token: 'sk_live_secret123456' });
  });

  if (opts?.extraProtectedRoute) {
    app.get('/admin/stats', authn, authz, (ctx) => {
      ctx.json({ users: 42 });
    });
  }

  if (opts?.extraUnprotectedMutation) {
    app.post('/unsafe', (ctx) => {
      ctx.json({ unsafe: true });
    });
  }

  if (opts?.withOpaqueGuard) {
    const mysteryMw = async (_ctx: unknown, next: () => Promise<void>) => {
      await next();
    };
    app.post('/opaque', mysteryMw, (ctx) => {
      ctx.json({ ok: true });
    });
  }

  if (opts?.withSecretBody) {
    app.get('/profile', (ctx) => {
      ctx.json({
        user: 'alice',
        apiKey: 'secret-token-abc-999',
        nested: { note: 'bearer-xyz-789' },
      });
    });
  }

  return app;
}

describe('Batch 3: @nextrush/ax agentic safety and CI ratchet', () => {
  it('populates effectNames on model.routes entries matching effects bitmask', async () => {
    const app = createSampleApp();
    await app.ready();
    const model = buildApplicationModel(app, { fresh: true });
    const postItems = model.routes.find((r) => r.method === 'POST' && r.path === '/items');
    expect(postItems).toBeDefined();
    expect(postItems?.effectNames).toEqual(
      expect.arrayContaining(['ENFORCES_AUTHN', 'ENFORCES_AUTHZ', 'VALIDATES_INPUT']),
    );
    const getHealth = model.routes.find((r) => r.method === 'GET' && r.path === '/health');
    expect(getHealth?.effectNames).toEqual([]);
  });

  it('pinpoints opaque middleware with stage index, scope, and name', async () => {
    const app = createSampleApp({ withOpaqueGuard: true });
    await app.ready();
    const report = doctor(app, { profile: 'strict-api' });
    const opaqueCheck = report.checks.find((c) => c.code === 'NR_SEC_OPAQUE_GUARD');
    expect(opaqueCheck).toBeDefined();
    expect(opaqueCheck?.message).toMatch(/#\d+/);
    expect(opaqueCheck?.message).toContain('mysteryMw');
    expect(opaqueCheck?.fix).toContain('mysteryMw');
  });

  it('ratchets doctor() checks against a baseline with failOn semantics', async () => {
    const baseApp = createSampleApp({ extraUnprotectedMutation: true });
    await baseApp.ready();
    const baseReport = doctor(baseApp, { profile: 'strict-api' });
    const baseFingerprints = baseReport.checks.map((c) => doctorFingerprint(c));
    expect(baseFingerprints.length).toBeGreaterThan(0);

    const sameReport = doctor(baseApp, {
      profile: 'strict-api',
      baseline: baseReport,
      failOn: 'new-warning',
    });
    expect(sameReport.ratchet?.ok).toBe(true);
    expect(sameReport.ratchet?.newWarnings).toBe(0);
    expect(sameReport.ratchet?.existingWarnings).toBeGreaterThan(0);

    const strictReport = doctor(baseApp, {
      profile: 'strict-api',
      baseline: baseFingerprints,
      failOn: 'warning',
    });
    expect(strictReport.ratchet?.ok).toBe(false);

    const regressedApp = createSampleApp({ extraUnprotectedMutation: true, withOpaqueGuard: true });
    await regressedApp.ready();
    const regressedReport = doctor(regressedApp, {
      profile: 'strict-api',
      baseline: baseFingerprints,
      failOn: 'new-warning',
    });
    expect(regressedReport.ratchet?.ok).toBe(false);
    expect(regressedReport.ratchet?.newWarnings).toBeGreaterThan(0);
  });

  it('explains semantic hash changes with diffModels()', async () => {
    const beforeApp = createSampleApp();
    await beforeApp.ready();
    const before = buildApplicationModel(beforeApp, { fresh: true });

    const afterApp = createSampleApp({ extraProtectedRoute: true, extraUnprotectedMutation: true });
    await afterApp.ready();
    const after = buildApplicationModel(afterApp, { fresh: true });

    const sameDiff = diffModels(before, before);
    expect(sameDiff.changed).toBe(false);
    expect(sameDiff.changedHashes).toEqual([]);
    expect(sameDiff.addedRoutes).toEqual([]);
    expect(sameDiff.removedRoutes).toEqual([]);
    expect(sameDiff.modifiedRoutes).toEqual([]);

    const diff = diffModels(before, after);
    expect(diff.changed).toBe(true);
    expect(diff.changedHashes).toContain('modelHash');
    expect(diff.addedRoutes.map((r) => `${r.method} ${r.path}`)).toEqual(
      expect.arrayContaining(['GET /admin/stats', 'POST /unsafe']),
    );
    expect(diff.removedRoutes).toEqual([]);
  });

  it('blocks mutating requests in readOnly/blockMethods mode and redacts response body patterns', async () => {
    const app = createSampleApp({ withSecretBody: true });
    await app.ready();

    await expect(
      trace(app, '/items', { method: 'POST', readOnly: true }),
    ).rejects.toMatchObject({ code: 'NR_AX_READONLY_BLOCKED', status: 403 });

    await expect(
      trace(app, '/health', { method: 'GET', blockMethods: ['get'] }),
    ).rejects.toMatchObject({ code: 'NR_AX_METHOD_BLOCKED', status: 403 });

    const traced = await trace(app, '/profile', {
      method: 'GET',
      redactPatterns: [/secret-token-[a-z0-9-]+/gi, 'bearer-xyz-789'],
    });
    expect(traced.secretsRedacted).toBe(true);
    expect(traced.body).toEqual({
      user: 'alice',
      apiKey: '[REDACTED]',
      nested: { note: '[REDACTED]' },
    });

    const batchRes = await batch(
      app,
      [
        { method: 'GET', path: '/health', expect: { status: 200 } },
        { method: 'POST', path: '/items', expect: { status: 201 } },
      ],
      { readOnly: true },
    );
    expect(batchRes.ok).toBe(false);
    expect(batchRes.steps[0]?.pass).toBe(true);
    expect(batchRes.steps[1]?.pass).toBe(false);
    expect(batchRes.steps[1]?.diffs.join(' ')).toContain('NR_AX_READONLY_BLOCKED');
  });

  it('builds compact JSON and markdown security matrices with matrix()', async () => {
    const app = createSampleApp({ extraUnprotectedMutation: true });
    await app.ready();

    const jsonMatrix = matrix(app);
    expect(jsonMatrix.schema).toBe('nextrush.matrix.v1');
    expect(jsonMatrix.summary.total).toBe(3);
    expect(jsonMatrix.summary.unauthenticatedMutations).toBe(1);
    const itemsRow = jsonMatrix.rows.find((r) => r.method === 'POST' && r.path === '/items');
    expect(itemsRow?.authenticated).toBe(true);
    expect(itemsRow?.authorized).toBe(true);
    expect(itemsRow?.validatesInput).toBe(true);

    const mdMatrix = matrix(app, { format: 'markdown' });
    expect(mdMatrix.markdown).toContain('| Method | Path |');
    expect(mdMatrix.markdown).toContain('/items');
    expect(mdMatrix.markdown).toContain('/unsafe');
  });
});
