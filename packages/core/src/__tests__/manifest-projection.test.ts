import { describe, expect, it } from 'vitest';
import { CURRENT_IR_SCHEMA_VERSION, RouteCaps, StageEffects, StageKind, tagStage } from '@nextrush/stage-meta';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import type {
  CompiledApp,
  CompiledAppIR,
  CompiledRouteIR,
  Middleware,
  Router,
  StageIR,
} from '@nextrush/types';
import type { PipelineSegment } from '../compiler/pipeline-segments';
import { projectCompiledManifest } from '../manifest';

function makeCompiled(ir: CompiledAppIR): CompiledApp {
  return {
    ir,
    hasTelemetry: ir.hasTelemetry,
    syncDispatchSafe: false,
    hasGlobalFallback: ir.fallbackStages.length > 0,
    dispatch: () => RESOLVED_PROMISE,
  } as unknown as CompiledApp;
}

describe('Manifest projection', () => {
  it('projects stage effects, security capabilities, skipOnBodyless, and deduplicates originStageId', () => {
    const sharedFn: Middleware = tagStage(async (_ctx, next) => next(), StageKind.BEFORE);
    const bodyFn: Middleware = tagStage(async (_ctx, next) => next(), StageKind.BODY);
    const emptyCapsFn: Middleware = tagStage(async (_ctx, next) => next(), StageKind.BEFORE);
    const handlerFn: Middleware = () => RESOLVED_PROMISE;

    const caps = ['authn', 'csrf'] as const;
    const fbStage: StageIR = {
      kind: StageKind.BEFORE,
      name: 'sharedGlobal',
      fn: sharedFn,
      effects: StageEffects.HARDENS_HTTP,
      securityCapabilities: [...caps],
    };
    const bodyStage: StageIR = {
      kind: StageKind.BODY,
      name: 'bodyParse',
      fn: bodyFn,
      skipOnBodyless: true,
    };
    const emptyCapsStage: StageIR = {
      kind: StageKind.BEFORE,
      name: 'emptyCaps',
      fn: emptyCapsFn,
      securityCapabilities: [],
      skipOnBodyless: false,
    };
    const sameFnClone: StageIR = {
      kind: StageKind.BEFORE,
      name: 'sharedClone',
      fn: sharedFn,
    };

    const enumValues = ['open', 'closed'];
    const acceptQueryValues = ['limit', 'offset'];
    const route: CompiledRouteIR = {
      id: 2,
      method: 'POST',
      pattern: '/v1/items/:id',
      mountPrefix: '/v1',
      staticSegments: ['v1', 'items', null],
      params: [
        { name: 'id', segmentIndex: 2 },
        { name: 'kind', segmentIndex: 2, constraint: { kind: 'int', raw: 'int' } },
        { name: 'status', segmentIndex: 2, constraint: { kind: 'enum', raw: 'open|closed', values: enumValues } },
      ],
      acceptQuery: acceptQueryValues,
      metadata: { summary: 'Update item', tags: ['items'] },
      isWildcard: false,
      allowHeader: 'POST',
      caps: RouteCaps.NONE,
      executionTier: 'route-first-lean',
      stages: [fbStage, sameFnClone, bodyStage, emptyCapsStage, { kind: StageKind.HANDLER, name: 'h', fn: handlerFn }],
      handler: handlerFn,
      autoHead: false,
    };

    const sourceCaps = fbStage.securityCapabilities as string[];

    const manifest = projectCompiledManifest(
      makeCompiled({
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
        routes: [route],
        fallbackStages: [fbStage],
        hasTelemetry: true,
        isProduction: true,
        strict: true,
        caseSensitive: true,
      })
    );

    acceptQueryValues.push('mutated');
    sourceCaps.push('rate-limit');
    enumValues.push('mutated');

    expect(manifest.schema).toBe('nextrush.manifest.v1');
    expect(manifest.hasTelemetry).toBe(true);
    expect(manifest.isProduction).toBe(true);
    expect(manifest.strict).toBe(true);
    expect(manifest.caseSensitive).toBe(true);
    expect(manifest.segments).toBeUndefined();
    expect(manifest.routes[0]!.metadata?.summary).toBe('Update item');
    expect(manifest.routes[0]!.metadata?.tags).toEqual(['items']);
    expect(Object.isFrozen(manifest.routes[0]!.metadata?.tags)).toBe(true);

    const mFb = manifest.fallbackStages[0]!;
    expect(mFb.effects).toBe(StageEffects.HARDENS_HTTP);
    expect(mFb.securityCapabilities).toEqual(['authn', 'csrf']);
    expect(Object.isFrozen(mFb.securityCapabilities)).toBe(true);
    expect('skipOnBodyless' in mFb).toBe(false);

    const mRoute = manifest.routes[0]!;
    expect(mRoute.mountPrefix).toBe('/v1');
    expect(mRoute.acceptQuery).toEqual(['limit', 'offset']);
    expect(Object.isFrozen(mRoute.acceptQuery)).toBe(true);
    expect(mRoute.params[0]).toEqual({ name: 'id', segmentIndex: 2 });
    expect(Object.isFrozen(mRoute.params[0])).toBe(true);
    expect(mRoute.params[1]!.constraint).toEqual({ kind: 'int', raw: 'int' });
    expect(Object.isFrozen(mRoute.params[1]!.constraint)).toBe(true);
    expect(mRoute.params[2]!.constraint).toEqual({ kind: 'enum', raw: 'open|closed', values: ['open', 'closed'] });
    expect(Object.isFrozen(mRoute.params[2]!.constraint)).toBe(true);
    expect(Object.isFrozen((mRoute.params[2]!.constraint as { values: readonly string[] }).values)).toBe(true);

    expect(mRoute.stages[0]!.originStageId).toBe(mFb.originStageId);
    expect(mRoute.stages[1]!.originStageId).toBe(mFb.originStageId);
    expect(mRoute.stages[2]!.skipOnBodyless).toBe(true);
    expect('securityCapabilities' in mRoute.stages[3]!).toBe(false);
    expect('skipOnBodyless' in mRoute.stages[3]!).toBe(false);
  });

  it('projects all pipeline segment kinds with optional fields present and absent', () => {
    const noop: Middleware = () => RESOLVED_PROMISE;
    const dummyRouter = {} as Router;
    const prefixes = ['/api'];
    const segments: PipelineSegment[] = [
      { kind: 'stage', middleware: noop, seq: 0, category: 'security', meta: { name: 'helmet' } },
      { kind: 'stage', middleware: noop, seq: 1 },
      {
        kind: 'baked-mount',
        prefixes,
        mountPath: '/api',
        router: dummyRouter,
        state: 'declared',
        patterns: ['/api/a', '/api/b'],
        seq: 2,
      },
      { kind: 'baked-mount', prefixes: ['/v2'], mountPath: '/v2', router: dummyRouter, seq: 3 },
      { kind: 'unbaked-mount', prefixes: ['/legacy'], middleware: noop, router: dummyRouter, state: 'observed', seq: 4 },
      { kind: 'unbaked-mount', prefixes: ['/raw'], middleware: noop, router: dummyRouter, seq: 5 },
      { kind: 'root', seq: 6 },
      { kind: 'error-marker', seq: 7 },
    ];

    const manifest = projectCompiledManifest(
      makeCompiled({
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
        routes: [],
        fallbackStages: [],
        hasTelemetry: false,
        isProduction: false,
        strict: false,
        caseSensitive: false,
      }),
      segments
    );

    prefixes.push('/mutated');

    expect(manifest.segments).toEqual([
      { kind: 'stage', seq: 0, name: 'helmet', category: 'security' },
      { kind: 'stage', seq: 1 },
      { kind: 'baked-mount', seq: 2, prefixes: ['/api'], state: 'declared', routeCount: 2 },
      { kind: 'baked-mount', seq: 3, prefixes: ['/v2'] },
      { kind: 'unbaked-mount', seq: 4, prefixes: ['/legacy'], state: 'observed' },
      { kind: 'unbaked-mount', seq: 5, prefixes: ['/raw'] },
      { kind: 'root', seq: 6 },
      { kind: 'error-marker', seq: 7 },
    ]);
    expect(Object.isFrozen(manifest.segments)).toBe(true);
    expect(Object.isFrozen(manifest.segments![2]!.prefixes)).toBe(true);
    for (const seg of manifest.segments!) {
      expect(Object.isFrozen(seg)).toBe(true);
    }
  });
});
