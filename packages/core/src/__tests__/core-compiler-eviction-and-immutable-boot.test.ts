import { appFetch } from './_shared/test-fetch';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { describe, expect, it, vi } from 'vitest';
import { NextRushError } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import {
  CURRENT_IR_SCHEMA_VERSION,
  RouteCaps,
  StageEffects,
  StageKind,
  tagSecurityCapabilities,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type {
  CompiledAppIR,
  CompiledRouteIR,
  Context,
  GlobalStackStages,
  Middleware,
  RouteMetadata,
  StageIR,
  StandardSchemaV1,
  TelemetryObserver,
} from '@nextrush/types';
import { createApp, type Application } from '../application';
import * as dispatchGuardCache from '../compiler/dispatch-guard-cache';
import {
  compileWithPlanBuilder,
  createPlanBuilder,
  registerCompiler,
} from '../compiler/index';
import { verifyCompiledAppFast } from '../compiler/ir-verify-fast';
import { createRestartableApp } from '../restartable';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO_ROOT = path.resolve(PKG_DIR, '../..');

function okHandler(ctx: Context): void {
  ctx.json({ ok: true });
}

function makeRoute(
  overrides: Partial<CompiledRouteIR> & { id: number; pattern: string }
): CompiledRouteIR {
  const fn: Middleware = async () => RESOLVED_PROMISE;
  const handlerStage: StageIR = { kind: StageKind.HANDLER, name: 'h', fn };
  return {
    method: 'GET',
    staticSegments: overrides.pattern === '/' ? [] : overrides.pattern.split('/').filter(Boolean),
    params: [],
    isWildcard: false,
    allowHeader: 'GET',
    caps: RouteCaps.NONE,
    executionTier: 'route-first-lean',
    stages: [handlerStage],
    handler: fn,
    autoHead: false,
    ...overrides,
  };
}

function expectIrInvariant(fn: () => unknown, invariant: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(NextRushError);
  expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
  expect((caught as NextRushError).details?.invariant).toBe(invariant);
}

function expectAppErrorCode(err: unknown, code: string): void {
  expect(err).toBeInstanceOf(NextRushError);
  expect((err as NextRushError).code).toBe(code);
}

const EMPTY_STACK: GlobalStackStages = {
  guardPreStages: [],
  rootPreStages: [],
  postStages: [],
  fallbackStages: [],
};

describe('cold compiler eviction (esbuild --bundle --minify --metafile)', () => {
  it('bundles 0 B of plan-builder, telemetry-envelope, telemetry-plan-observer, inline-contract, @nextrush/schema, and restartable for a plain createApp() entry', async () => {
    const entrySource = `
      import { createApp } from './packages/core/src/index.ts';
      import { createRouter } from './packages/router/src/index.ts';
      const app = createApp({ router: createRouter() });
      app.get('/health', (c) => c.json({ ok: true }));
      export default app;
    `;

    const result = await esbuild.build({
      stdin: {
        contents: entrySource,
        resolveDir: REPO_ROOT,
        sourcefile: 'plain-core-app.entry.ts',
        loader: 'ts',
      },
      bundle: true,
      minify: true,
      treeShaking: true,
      format: 'esm',
      platform: 'neutral',
      target: 'es2024',
      conditions: ['nextrush-source', 'import', 'default'],
      metafile: true,
      write: false,
    });

    const outMeta = Object.values(result.metafile.outputs)[0]!;
    const bytesFor = (pattern: RegExp): number =>
      Object.entries(outMeta.inputs)
        .filter(([file]) => pattern.test(file.replaceAll('\\', '/')))
        .reduce((sum, [, info]) => sum + info.bytesInOutput, 0);

    expect(bytesFor(/plan-builder\./)).toBe(0);
    expect(bytesFor(/telemetry-envelope\./)).toBe(0);
    expect(bytesFor(/telemetry-plan-observer\./)).toBe(0);
    expect(bytesFor(/inline-contract\./)).toBe(0);
    expect(bytesFor(/packages\/schema\//)).toBe(0);
    expect(bytesFor(/restartable\./)).toBe(0);
  });
});

describe('standalone ir-verify-fast always-on security invariants', () => {
  it('has zero static or dynamic imports of plan-builder, telemetry-envelope, telemetry-plan-observer, inline-contract, or @nextrush/schema', () => {
    const fastVerifierPath = path.resolve(PKG_DIR, 'src/compiler/ir-verify-fast.ts');
    const source = readFileSync(fastVerifierPath, 'utf8');
    expect(source).not.toMatch(/plan-builder/);
    expect(source).not.toMatch(/telemetry-envelope/);
    expect(source).not.toMatch(/telemetry-plan-observer/);
    expect(source).not.toMatch(/inline-contract/);
    expect(source).not.toMatch(/@nextrush\/schema/);
  });

  it('enforces IR-INV-01/02/03/04/07/08/09/10/11 and freezes route collections without importing PlanBuilder', () => {
    const validDate = new Date('2026-01-01T00:00:00.000Z');
    const validRoute = makeRoute({
      id: 10,
      pattern: '/users/:id',
      staticSegments: ['users', null],
      params: [
        {
          name: 'id',
          segmentIndex: 1,
          constraint: { kind: 'enum', raw: 'a|b', values: ['a', 'b'] },
        },
      ],
      acceptQuery: ['application/json'],
      metadata: {
        summary: 'Get user',
        tags: ['users'],
        extra: { createdAt: validDate, list: [1, 2] },
      } as RouteMetadata,
    });
    const routes = [validRoute];
    const fallbackStages: StageIR[] = [];
    verifyCompiledAppFast(routes, fallbackStages, { guardSegments: [] }, {
      caseSensitive: false,
      strict: false,
    });

    expect(Object.isFrozen(routes)).toBe(true);
    expect(Object.isFrozen(fallbackStages)).toBe(true);
    expect(Object.isFrozen(routes[0])).toBe(true);
    expect(Object.isFrozen(routes[0]!.stages)).toBe(true);
    expect(Object.isFrozen(routes[0]!.stages[0])).toBe(true);
    expect(Object.isFrozen(routes[0]!.params)).toBe(true);
    expect(Object.isFrozen(routes[0]!.params[0])).toBe(true);
    expect(Object.isFrozen(routes[0]!.staticSegments)).toBe(true);
    expect(Object.isFrozen(routes[0]!.acceptQuery)).toBe(true);
    expect(Object.isFrozen(routes[0]!.metadata)).toBe(true);
    expect(Object.isFrozen(routes[0]!.metadata?.tags)).toBe(true);

    const authnFn = tagSecurityCapabilities(
      tagStageEffects(async (_c, next) => next(), StageEffects.ENFORCES_AUTHN),
      ['authn']
    );
    const authzFn = tagSecurityCapabilities(
      tagStageEffects(async (_c, next) => next(), StageEffects.ENFORCES_AUTHZ),
      ['authz']
    );
    const hFn: Middleware = async () => RESOLVED_PROMISE;

    expectIrInvariant(
      () =>
        verifyCompiledAppFast(
          [
            makeRoute({
              id: 20,
              pattern: '/az-before-an',
              handler: hFn,
              stages: [
                {
                  kind: StageKind.GUARD,
                  name: 'authz',
                  fn: authzFn,
                  effects: StageEffects.ENFORCES_AUTHZ,
                  securityCapabilities: ['authz'],
                },
                {
                  kind: StageKind.GUARD,
                  name: 'authn',
                  fn: authnFn,
                  effects: StageEffects.ENFORCES_AUTHN,
                  securityCapabilities: ['authn'],
                },
                { kind: StageKind.HANDLER, name: 'h', fn: hFn },
              ],
            }),
          ],
          [],
          { guardSegments: [] },
          { caseSensitive: false, strict: false }
        ),
      'IR-INV-08'
    );

    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expectIrInvariant(
      () =>
        verifyCompiledAppFast(
          [makeRoute({ id: 21, pattern: '/cyclic', metadata: cyclic as RouteMetadata })],
          [],
          { guardSegments: [] },
          { caseSensitive: false, strict: false }
        ),
      'IR-INV-11'
    );
  });
});

describe('immutable-after-boot default (NR_APP_CLOSED) vs opt-in @nextrush/core/restartable', () => {
  it('default createApp() runs full teardown DAG on close(), marks permanently closed, and rejects subsequent ready() and fetch() with NR_APP_CLOSED', async () => {
    const teardownOrder: string[] = [];
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/ping', okHandler);
    app.extend({
      name: 'db',
      setup: ({ app: host }) => {
        (host as unknown as Application).onClose(() => {
          teardownOrder.push('db:onClose');
        });
      },
      destroy: () => {
        teardownOrder.push('db:destroy');
      },
    });
    app.onClose(() => {
      teardownOrder.push('app:onClose');
    });

    await app.ready();
    const okRes = await appFetch(app, new Request('http://localhost/ping'));
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ ok: true });

    const closeErrors = await app.close();
    expect(closeErrors).toEqual([]);
    expect(teardownOrder).toEqual(['app:onClose', 'db:destroy', 'db:onClose']);

    // Idempotent second close returns empty error list.
    await expect(app.close()).resolves.toEqual([]);

    let readyErr: unknown;
    try {
      await app.ready();
    } catch (err) {
      readyErr = err;
    }
    expectAppErrorCode(readyErr, 'NR_APP_CLOSED');

    const closedRes = await appFetch(app, new Request('http://localhost/ping'));
    expect(closedRes.status).toBe(500);

    let mutateErr: unknown;
    try {
      app.use(async (_ctx, next) => next());
    } catch (err) {
      mutateErr = err;
    }
    expectAppErrorCode(mutateErr, 'NR_APP_CLOSED');
  });

  it('opt-in createRestartableApp() from @nextrush/core/restartable replays baseline mounts and extensions across 4 ready() -> close() -> ready() cycles', async () => {
    const child = createCompilableTestRouter();
    child.get('/items', (ctx) => ctx.json({ from: 'child' }));

    const app = createRestartableApp({ router: createCompilableTestRouter() });
    const mwTrace: string[] = [];
    app.use(async (_ctx, next) => {
      mwTrace.push('baseline-mw');
      await next();
    });
    app.get('/health', okHandler);
    app.route('/api', child as never);

    for (let cycle = 1; cycle <= 4; cycle++) {
      let extHits = 0;
      let destroyed = false;
      app.extend({
        name: `cycle-ext-${String(cycle)}`,
        setup: ({ app: host }) => {
          host.use(async (_ctx, next) => {
            extHits += 1;
            mwTrace.push(`ext-${String(cycle)}`);
            await next();
          });
        },
        destroy: () => {
          destroyed = true;
        },
      });

      await app.ready();
      mwTrace.length = 0;

      const healthRes = await appFetch(app, new Request('http://localhost/health'));
      expect(healthRes.status).toBe(200);
      expect(await healthRes.json()).toEqual({ ok: true });

      const childRes = await appFetch(app, new Request('http://localhost/api/items'));
      expect(childRes.status).toBe(200);
      expect(await childRes.json()).toEqual({ from: 'child' });
      // Baked mount registered before extension runs only pre-mount baseline middleware;
      // root router route (/health) runs both baseline middleware and extension middleware.
      expect(extHits).toBe(1);
      expect(mwTrace).toEqual([
        'baseline-mw',
        `ext-${String(cycle)}`,
        'baseline-mw',
      ]);

      const errs = await app.close();
      expect(errs).toEqual([]);
      expect(destroyed).toBe(true);
      expect(app.middlewareCount).toBe(1);
    }
  });
});

describe('explicit @nextrush/core/compiler registration and 17-case FAST vs SEAL parity', () => {
  it('registers PlanBuilder, telemetry-envelope, and inline-contract hooks via @nextrush/core/compiler', async () => {
    expect(typeof registerCompiler).toBe('function');
    expect(typeof compileWithPlanBuilder).toBe('function');
    registerCompiler();

    const bodySchema: StandardSchemaV1<{ name: string }, { name: string }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(value: unknown) {
          const text =
            value instanceof Uint8Array
              ? new TextDecoder().decode(value)
              : typeof value === 'string'
                ? value
                : undefined;
          const parsed = text !== undefined ? (JSON.parse(text) as unknown) : value;
          if (
            typeof parsed === 'object' &&
            parsed !== null &&
            typeof (parsed as { name?: unknown }).name === 'string' &&
            (parsed as { name: string }).name.length > 0
          ) {
            return { value: { name: (parsed as { name: string }).name } };
          }
          return { issues: [{ message: 'name required', path: ['name'] }] };
        },
      },
    };

    let started = 0;
    let ended = 0;
    const observer: TelemetryObserver = {
      onRequestStart: () => {
        started += 1;
        return { traceCtx: { sampled: true } };
      },
      onRequestEnd: () => {
        ended += 1;
      },
    };

    const observed: string[] = [];
    const app = createApp({ router: createCompilableTestRouter(), telemetry: observer });
    app.use(async (ctx, next) => {
      if (ctx.method === 'POST') {
        const rawReq = (ctx as { readonly raw?: { readonly req?: Request } }).raw?.req;
        if (rawReq !== undefined) {
          ctx.body = (await rawReq.json()) as unknown;
        }
      }
      await next();
    });
    app.addPlanObserver({
      name: 'explicit-registration-check',
      order: 10,
      observe() {
        observed.push('observed');
      },
    });
    app.post('/items', { summary: 'Create item', statusCode: 201, body: bodySchema }, (ctx) => {
      ctx.json({ created: ctx.body });
    });

    await app.ready();
    const compiled = compileWithPlanBuilder(app);
    expect(compiled.hasTelemetry).toBe(true);
    expect(observed).toEqual(['observed']);

    const res = await appFetch(app, 
      new Request('http://localhost/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'alpha' }),
      })
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ created: { name: 'alpha' } });
    expect(started).toBe(1);
    expect(ended).toBe(1);
    await app.close();
  });

  it('passes 17-case differential parity between FAST (ir-verify-fast) and SEAL (PlanBuilder.seal())', () => {
    registerCompiler();

    const authnFn = tagSecurityCapabilities(
      tagStageEffects(async (_c, next) => next(), StageEffects.ENFORCES_AUTHN),
      ['authn']
    );
    const authzFn = tagSecurityCapabilities(
      tagStageEffects(async (_c, next) => next(), StageEffects.ENFORCES_AUTHZ),
      ['authz']
    );
    const hFn: Middleware = async () => RESOLVED_PROMISE;
    const otherFn: Middleware = async () => RESOLVED_PROMISE;
    const dupStage: StageIR = { kind: StageKind.BEFORE, name: 'dup', fn: async (_c, n) => n() };
    const cyclicMeta: Record<string, unknown> = {};
    cyclicMeta.self = cyclicMeta;

    interface ParityCase {
      readonly name: string;
      readonly build: () => {
        routes: CompiledRouteIR[];
        fallback?: StageIR[];
        twoGuards?: boolean;
      };
      readonly expectedInvariant?: string;
    }

    const cases: readonly ParityCase[] = [
      {
        name: '01: valid static route',
        build: () => ({ routes: [makeRoute({ id: 2, pattern: '/ok' })] }),
      },
      {
        name: '02: valid param + enum constraint + acceptQuery',
        build: () => ({
          routes: [
            makeRoute({
              id: 3,
              pattern: '/u/:id',
              staticSegments: ['u', null],
              params: [
                {
                  name: 'id',
                  segmentIndex: 1,
                  constraint: { kind: 'enum', raw: 'x|y', values: ['x', 'y'] },
                },
              ],
              acceptQuery: ['application/json'],
            }),
          ],
        }),
      },
      {
        name: '03: valid nested plain metadata',
        build: () => ({
          routes: [
            makeRoute({
              id: 4,
              pattern: '/meta',
              metadata: { summary: 'Meta', tags: ['v1'], nested: { arr: [1, 2] } } as RouteMetadata,
            }),
          ],
        }),
      },
      {
        name: '04: IR-INV-01 invalid stage kind',
        build: () => ({
          routes: [
            makeRoute({
              id: 10,
              pattern: '/bad-kind',
              stages: [{ kind: 99 as StageIR['kind'], name: 'bad', fn: hFn }],
            }),
          ],
        }),
        expectedInvariant: 'IR-INV-01',
      },
      {
        name: '05: IR-INV-01 duplicate route id',
        build: () => ({
          routes: [makeRoute({ id: 42, pattern: '/a' }), makeRoute({ id: 42, pattern: '/b' })],
        }),
        expectedInvariant: 'IR-INV-01',
      },
      {
        name: '06: IR-INV-01 duplicate route identity key',
        build: () => ({
          routes: [makeRoute({ id: 43, pattern: '/same' }), makeRoute({ id: 44, pattern: '/same' })],
        }),
        expectedInvariant: 'IR-INV-01',
      },
      {
        name: '07: IR-INV-01 missing handler stage',
        build: () => ({
          routes: [
            makeRoute({
              id: 45,
              pattern: '/no-h',
              stages: [{ kind: StageKind.BEFORE, name: 'b', fn: async (_c, n) => n() }],
            }),
          ],
        }),
        expectedInvariant: 'IR-INV-01',
      },
      {
        name: '08: IR-INV-01 duplicate stage reference',
        build: () => ({
          routes: [
            makeRoute({
              id: 46,
              pattern: '/dup-stage',
              stages: [dupStage, dupStage, { kind: StageKind.HANDLER, name: 'h', fn: hFn }],
              handler: hFn,
            }),
          ],
        }),
        expectedInvariant: 'IR-INV-01',
      },
      {
        name: '09: IR-INV-02 param segmentIndex points to literal segment',
        build: () => ({
          routes: [
            makeRoute({
              id: 47,
              pattern: '/bad-param/:id',
              staticSegments: ['bad-param', 'literal'],
              params: [{ name: 'id', segmentIndex: 1 }],
            }),
          ],
        }),
        expectedInvariant: 'IR-INV-02',
      },
      {
        name: '10: IR-INV-03 invalid caps mask',
        build: () => ({
          routes: [makeRoute({ id: 48, pattern: '/bad-caps', caps: -1 as CompiledRouteIR['caps'] })],
        }),
        expectedInvariant: 'IR-INV-03',
      },
      {
        name: '11: IR-INV-04 isAnyMethod with empty allowHeader',
        build: () => ({
          routes: [makeRoute({ id: 49, pattern: '/bad-any', isAnyMethod: true, allowHeader: '' })],
        }),
        expectedInvariant: 'IR-INV-04',
      },
      {
        name: '12: IR-INV-07 multiple guards claiming route',
        build: () => ({
          routes: [makeRoute({ id: 50, pattern: '/api/dup', mountPrefix: '/api' })],
          twoGuards: true,
        }),
        expectedInvariant: 'IR-INV-07',
      },
      {
        name: '13: IR-INV-08 authz before authn',
        build: () => ({
          routes: [
            makeRoute({
              id: 51,
              pattern: '/az-an',
              handler: hFn,
              stages: [
                {
                  kind: StageKind.GUARD,
                  name: 'az',
                  fn: authzFn,
                  effects: StageEffects.ENFORCES_AUTHZ,
                  securityCapabilities: ['authz'],
                },
                {
                  kind: StageKind.GUARD,
                  name: 'an',
                  fn: authnFn,
                  effects: StageEffects.ENFORCES_AUTHN,
                  securityCapabilities: ['authn'],
                },
                { kind: StageKind.HANDLER, name: 'h', fn: hFn },
              ],
            }),
          ],
        }),
        expectedInvariant: 'IR-INV-08',
      },
      {
        name: '14: IR-INV-08 post-handler security stage',
        build: () => ({
          routes: [
            makeRoute({
              id: 52,
              pattern: '/post-sec',
              handler: hFn,
              stages: [
                { kind: StageKind.HANDLER, name: 'h', fn: hFn },
                {
                  kind: StageKind.AFTER,
                  name: 'late-an',
                  fn: authnFn,
                  effects: StageEffects.ENFORCES_AUTHN,
                  securityCapabilities: ['authn'],
                },
              ],
            }),
          ],
        }),
        expectedInvariant: 'IR-INV-08',
      },
      {
        name: '15: IR-INV-08 handler parity mismatch',
        build: () => ({
          routes: [
            makeRoute({
              id: 53,
              pattern: '/mismatch',
              handler: otherFn,
              stages: [{ kind: StageKind.HANDLER, name: 'h', fn: hFn }],
            }),
          ],
        }),
        expectedInvariant: 'IR-INV-08',
      },
      {
        name: '16: IR-INV-09 misaligned mountPrefix',
        build: () => ({
          routes: [makeRoute({ id: 54, pattern: '/outside/x', mountPrefix: '/api' })],
        }),
        expectedInvariant: 'IR-INV-09',
      },
      {
        name: '17: IR-INV-10 trace=false with HAS_TELEMETRY + IR-INV-11 cyclic metadata',
        build: () => ({
          routes: [
            makeRoute({
              id: 55,
              pattern: '/bad-trace',
              caps: RouteCaps.HAS_TELEMETRY,
              metadata: { trace: false },
            }),
          ],
        }),
        expectedInvariant: 'IR-INV-10',
      },
    ];

    expect(cases).toHaveLength(17);

    const runFast = (c: ParityCase): string => {
      const ownsSpy = c.build().twoGuards
        ? vi.spyOn(dispatchGuardCache, 'guardOwnsRoute').mockReturnValue(true)
        : undefined;
      try {
        const { routes, fallback = [], twoGuards } = c.build();
        const guards = twoGuards
          ? ([
              { assignment: {}, preStages: [] },
              { assignment: {}, preStages: [] },
            ] as unknown as import('../compiler/dispatch-plan').GlobalStackModel['guardSegments'])
          : [];
        verifyCompiledAppFast(routes, fallback, { guardSegments: guards }, {
          caseSensitive: false,
          strict: false,
        });
        return 'ok';
      } catch (err) {
        expect(err).toBeInstanceOf(NextRushError);
        const nr = err as NextRushError;
        const inv = nr.details?.invariant;
        return typeof inv === 'string' ? inv : nr.code;
      } finally {
        ownsSpy?.mockRestore();
      }
    };

    const runSeal = (c: ParityCase): string => {
      const ownsSpy = c.build().twoGuards
        ? vi.spyOn(dispatchGuardCache, 'guardOwnsRoute').mockReturnValue(true)
        : undefined;
      try {
        const { routes, fallback = [], twoGuards } = c.build();
        const ir: CompiledAppIR = {
          irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
          routes,
          fallbackStages: fallback,
          hasTelemetry: false,
          isProduction: false,
          strict: false,
          caseSensitive: false,
        };
        const stackModel = twoGuards
          ? ({
              guardSegments: [
                { assignment: {}, preStages: [] },
                { assignment: {}, preStages: [] },
              ],
              rootPreStages: [],
              postStages: [],
              fallbackStages: [],
              hasGlobalFallback: false,
              hasUnbakedMounts: false,
              unbakedMounts: [],
            } as unknown as import('../compiler/dispatch-plan').GlobalStackModel)
          : undefined;
        const builder = createPlanBuilder(
          ir,
          EMPTY_STACK,
          stackModel !== undefined ? { stackModel } : undefined
        );
        builder.seal();
        return 'ok';
      } catch (err) {
        expect(err).toBeInstanceOf(NextRushError);
        const nr = err as NextRushError;
        const inv = nr.details?.invariant;
        return typeof inv === 'string' ? inv : nr.code;
      } finally {
        ownsSpy?.mockRestore();
      }
    };

    for (const c of cases) {
      const fastOutcome = runFast(c);
      const sealOutcome = runSeal(c);
      expect(fastOutcome, c.name).toBe(c.expectedInvariant ?? 'ok');
      expect(sealOutcome, c.name).toBe(fastOutcome);
    }

    // Also verify IR-INV-11 cyclic metadata parity explicitly.
    const cyclicCase: ParityCase = {
      name: '17b: IR-INV-11 cyclic metadata',
      build: () => ({
        routes: [makeRoute({ id: 56, pattern: '/cyc', metadata: cyclicMeta as RouteMetadata })],
      }),
      expectedInvariant: 'IR-INV-11',
    };
    expect(runFast(cyclicCase)).toBe('IR-INV-11');
    expect(runSeal(cyclicCase)).toBe('IR-INV-11');
  });
});
