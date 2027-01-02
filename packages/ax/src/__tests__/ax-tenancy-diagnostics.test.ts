import { createApp as createBareApp } from '@nextrush/core';
import { registerCompiler } from '@nextrush/core/compiler';
import {
  CURRENT_IR_SCHEMA_VERSION,
  StageEffects,
  StageKind,
  TENANCY_STAGE_KEY,
  forwardStageMeta,
  tagSecurityCapabilities,
  tagStage,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { CompiledApp, CompiledRouteIR, HttpMethod, StageIR } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import {
  analyzeSecurityPolicy,
  buildApplicationModel,
  doctor,
  matrix,
} from '../index';

registerCompiler();

function createTestApp() {
  return createBareApp({ router: createCompilableTestRouter() });
}

function makeTenancyMw(name = 'tenancy') {
  const fn: StageIR['fn'] = (_ctx, next) => next();
  tagStage(fn, StageKind.GUARD);
  tagStageEffects(fn, StageEffects.PARSES_IDENTITY);
  Object.defineProperties(fn, {
    name: { value: name, configurable: true },
    [TENANCY_STAGE_KEY]: { value: true, enumerable: false, configurable: true },
  });
  return fn;
}

function makeAuthMw(name = 'authProtect', mode: 'authn' | 'authz' = 'authn') {
  const fn: StageIR['fn'] = (_ctx, next) => next();
  tagStage(fn, StageKind.GUARD);
  tagStageEffects(
    fn,
    mode === 'authn' ? StageEffects.ENFORCES_AUTHN : StageEffects.ENFORCES_AUTHZ,
  );
  tagSecurityCapabilities(fn, [mode]);
  Object.defineProperty(fn, 'name', { value: name, configurable: true });
  return fn;
}

function makeCompiledApp(routes: readonly CompiledRouteIR[]): CompiledApp {
  return {
    ir: {
      schemaVersion: CURRENT_IR_SCHEMA_VERSION,
      routes,
      globalStages: [],
      diagnostics: [],
    },
    matcher: {
      match: () => null,
    },
    dispatch: async () => new Response('ok'),
  } as unknown as CompiledApp;
}

function makeCompiledRoute(
  method: HttpMethod,
  pattern: string,
  stages: readonly StageIR[],
): CompiledRouteIR {
  const handler = stages.find((s) => s.kind === StageKind.HANDLER)?.fn ?? ((ctx) => ctx.json({ ok: true }));
  return {
    id: 0,
    method,
    pattern,
    stages,
    handler: handler as CompiledRouteIR['handler'],
    params: [],
    autoHead: false,
    executionTier: 'compiled',
  } as unknown as CompiledRouteIR;
}

describe('AX tenancy projection and NR_SEC_AUTH_BEFORE_TENANCY', () => {
  it('projects tenantScoped in model, matrix, summary, and securityHash', async () => {
    const tenancyMw = makeTenancyMw('erp-tenancy');
    const wrappedTenancyMw = forwardStageMeta(tenancyMw, (_ctx, next) => next());

    const appWithTenancy = createTestApp();
    appWithTenancy.get('/health', (ctx) => ctx.json({ ok: true }));
    appWithTenancy.get('/items', tenancyMw, (ctx) => ctx.json({ items: [] }));
    appWithTenancy.get('/wrapped', wrappedTenancyMw, (ctx) => ctx.json({ wrapped: true }));
    await appWithTenancy.ready();

    const appWithoutTenancy = createTestApp();
    appWithoutTenancy.get('/health', (ctx) => ctx.json({ ok: true }));
    appWithoutTenancy.get('/items', (ctx) => ctx.json({ items: [] }));
    appWithoutTenancy.get('/wrapped', (ctx) => ctx.json({ wrapped: true }));
    await appWithoutTenancy.ready();

    const modelWith = buildApplicationModel(appWithTenancy);
    const modelWithout = buildApplicationModel(appWithoutTenancy);

    expect(modelWith.routes.find((r) => r.path === '/items')?.tenantScoped).toBe(true);
    expect(modelWith.routes.find((r) => r.path === '/wrapped')?.tenantScoped).toBe(true);
    expect(modelWith.routes.find((r) => r.path === '/health')?.tenantScoped).not.toBe(true);
    expect(modelWith.hashes.securityHash).not.toBe(modelWithout.hashes.securityHash);

    const mat = matrix(appWithTenancy, { format: 'markdown' });
    expect(mat.schema).toBe('nextrush.matrix.v1');
    expect(mat.summary.tenantScoped).toBe(2);
    expect(mat.rows.find((r) => r.path === '/items')?.tenantScoped).toBe(true);
    expect(mat.rows.find((r) => r.path === '/wrapped')?.tenantScoped).toBe(true);
    expect(mat.rows.find((r) => r.path === '/health')?.tenantScoped).toBe(false);
    expect(mat.markdown).toContain(
      '| Method | Path | Policy | AuthN | AuthZ | Validated | RateLimit | Effects |',
    );
  });

  it('reports tenantScoped: 0 and false for non-tenant applications', async () => {
    const app = createTestApp();
    app.get('/ping', (ctx) => ctx.json({ pong: true }));
    await app.ready();

    const mat = matrix(app);
    expect(mat.schema).toBe('nextrush.matrix.v1');
    expect(mat.summary.tenantScoped).toBe(0);
    expect(mat.rows.every((r) => !r.tenantScoped)).toBe(true);
  });

  it('emits NR_SEC_AUTH_BEFORE_TENANCY for functional auth-before-tenancy (direct and wrapped) with strict escalation', async () => {
    const authMw = makeAuthMw('auth.protect');
    const tenancyMw = makeTenancyMw('erp-tenancy');
    const wrappedTenancyMw = forwardStageMeta(tenancyMw, (_ctx, next) => next());

    const app = createTestApp();
    app.get('/direct', authMw, tenancyMw, (ctx) => ctx.json({ ok: true }));
    app.get('/wrapped', authMw, wrappedTenancyMw, (ctx) => ctx.json({ ok: true }));
    app.get('/valid', tenancyMw, authMw, (ctx) => ctx.json({ ok: true }));
    await app.ready();

    const defaultReport = doctor(app);
    const defaultHits = defaultReport.checks.filter((c) => c.code === 'NR_SEC_AUTH_BEFORE_TENANCY');
    expect(defaultHits.map((c) => c.target).sort()).toEqual(['GET /direct', 'GET /wrapped']);
    for (const hit of defaultHits) {
      expect(hit.severity).toBe('warning');
      expect(hit.fix.toLowerCase()).toContain('tenancy');
    }

    const strictReport = doctor(app, { strict: true });
    const strictHits = strictReport.checks.filter((c) => c.code === 'NR_SEC_AUTH_BEFORE_TENANCY');
    expect(strictHits.map((c) => c.target).sort()).toEqual(['GET /direct', 'GET /wrapped']);
    for (const hit of strictHits) {
      expect(hit.severity).toBe('error');
    }
  });

  it('detects global auth before lowered/fused Class tenancy guard while allowing valid fused Class guard order', () => {
    const authFn = makeAuthMw('globalAuth', 'authn');
    const authzFn = makeAuthMw('globalAuthz', 'authz');
    const loweredTenancyGuardFn = makeTenancyMw('TenancyGuard');

    const fusedTenancyHandler: StageIR['fn'] = (_ctx, next) => next();
    tagStageEffects(fusedTenancyHandler, StageEffects.PARSES_IDENTITY);
    Object.defineProperty(fusedTenancyHandler, TENANCY_STAGE_KEY, {
      value: true,
      enumerable: false,
      configurable: true,
    });

    const fusedValidBothHandler: StageIR['fn'] = (_ctx, next) => next();
    tagStageEffects(fusedValidBothHandler, StageEffects.PARSES_IDENTITY | StageEffects.ENFORCES_AUTHN);
    tagSecurityCapabilities(fusedValidBothHandler, ['authn']);
    Object.defineProperty(fusedValidBothHandler, TENANCY_STAGE_KEY, {
      value: true,
      enumerable: false,
      configurable: true,
    });

    const routes: CompiledRouteIR[] = [
      makeCompiledRoute('GET', '/class-lowered-bad', [
        { kind: StageKind.GUARD, name: 'globalAuth', fn: authFn, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'] },
        { kind: StageKind.GUARD, name: 'TenancyGuard', fn: loweredTenancyGuardFn, effects: StageEffects.PARSES_IDENTITY },
        { kind: StageKind.HANDLER, name: 'handler', fn: (ctx) => ctx.json({ ok: true }) },
      ]),
      makeCompiledRoute('GET', '/class-fused-bad', [
        { kind: StageKind.GUARD, name: 'globalAuthz', fn: authzFn, effects: StageEffects.ENFORCES_AUTHZ, securityCapabilities: ['authz'] },
        { kind: StageKind.HANDLER, name: 'fusedHandler', fn: fusedTenancyHandler, effects: StageEffects.PARSES_IDENTITY },
      ]),
      makeCompiledRoute('GET', '/class-lowered-ok', [
        { kind: StageKind.GUARD, name: 'TenancyGuard', fn: loweredTenancyGuardFn, effects: StageEffects.PARSES_IDENTITY },
        { kind: StageKind.GUARD, name: 'globalAuth', fn: authFn, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'] },
        { kind: StageKind.HANDLER, name: 'handler', fn: (ctx) => ctx.json({ ok: true }) },
      ]),
      makeCompiledRoute('GET', '/class-fused-ok', [
        { kind: StageKind.HANDLER, name: 'fusedBothHandler', fn: fusedValidBothHandler, effects: StageEffects.PARSES_IDENTITY | StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'] },
      ]),
    ];

    const checks = analyzeSecurityPolicy(makeCompiledApp(routes), { strict: true });
    const hits = checks.filter((c) => c.code === 'NR_SEC_AUTH_BEFORE_TENANCY');
    expect(hits.map((c) => c.target).sort()).toEqual([
      'GET /class-fused-bad',
      'GET /class-lowered-bad',
    ]);
    for (const hit of hits) {
      expect(hit.severity).toBe('error');
    }
  });
});
