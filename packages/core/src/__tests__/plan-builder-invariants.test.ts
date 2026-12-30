import { describe, expect, it } from 'vitest';
import { NextRushError } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import {
  CURRENT_IR_SCHEMA_VERSION,
  RouteCaps,
  StageEffects,
  StageKind,
  stageWrapsOrigin,
  tagSecurityCapabilities,
  tagStage,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { CompiledAppIR, CompiledRouteIR, GlobalStackStages, Middleware, StageIR } from '@nextrush/types';
import {
  createPlanBuilder,
  extractClosedRouteMeta,
  runPlanObservers,
  type PlanObserver,
} from '../compiler/plan-builder';

const EMPTY_STACK: GlobalStackStages = {
  guardPreStages: [],
  rootPreStages: [],
  postStages: [],
  fallbackStages: [],
};

function makeRoute(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  const handler: Middleware = () => RESOLVED_PROMISE;
  return {
    id: 2,
    method: 'GET',
    pattern: '/items',
    staticSegments: ['items'],
    params: [],
    isWildcard: false,
    allowHeader: 'GET, HEAD',
    caps: RouteCaps.NONE,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }],
    handler,
    autoHead: false,
    ...overrides,
  };
}

function makeIr(routes: readonly CompiledRouteIR[], fallbackStages: readonly StageIR[] = []): CompiledAppIR {
  return {
    irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    routes,
    fallbackStages,
    hasTelemetry: false,
    isProduction: false,
    strict: false,
    caseSensitive: false,
  };
}

function expectCode(fn: () => unknown, code: string, invariant?: string): NextRushError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(NextRushError);
    const nr = err as NextRushError;
    expect(nr.code).toBe(code);
    if (invariant !== undefined) expect(nr.details?.invariant).toBe(invariant);
    return nr;
  }
  throw new Error(`Expected NextRushError ${code}`);
}

const fakeSchema = {
  '~standard': {
    version: 1 as const,
    vendor: 'test',
    validate: (v: unknown) => ({ value: v }),
  },
};

describe('PlanBuilder mutator and invariant enforcement', () => {
  it('validates setRouteCaps, setRouteExecutionTier, setHasTelemetry, and sealed immutability', () => {
    const route = makeRoute({
      metadata: { trace: false },
    });
    const b = createPlanBuilder(makeIr([route]), EMPTY_STACK);
    expectCode(() => b.setRouteCaps(0, RouteCaps.HAS_TELEMETRY), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-10');
    expectCode(() => b.setRouteCaps(0, -1 as never), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-03');
    expectCode(() => b.setRouteExecutionTier(0, 'unknown-tier' as never), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-03');

    const traced = makeRoute({ id: 3, pattern: '/traced' });
    const b2 = createPlanBuilder(makeIr([traced]), EMPTY_STACK);
    b2.setRouteCaps(0, RouteCaps.HAS_TELEMETRY);
    expect(b2.routes[0]!.caps).toBe(RouteCaps.HAS_TELEMETRY);
    expect(b2.routes[0]!.executionTier).toBe('tier1-direct');
    b2.setRouteCaps(0, RouteCaps.HAS_TELEMETRY | RouteCaps.HAS_ONION_WRAPPER);
    expectCode(() => b2.setRouteCaps(0, RouteCaps.HAS_TELEMETRY), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-03');
    expectCode(() => b2.setRouteExecutionTier(0, 'tier1-direct'), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-03');
    b2.setRouteExecutionTier(0, 'tier1-onion');
    expect(b2.routes[0]!.executionTier).toBe('tier1-onion');

    b2.setHasTelemetry(true);
    expectCode(() => b2.setHasTelemetry(false), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-08');

    const s1 = b2.seal();
    const s2 = b2.seal();
    expect(s2).toBe(s1);
    expectCode(() => b2.setHasTelemetry(true), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-08');
  });

  it('rejects syncDispatchSafe when telemetry or fallback stages are active', () => {
    const bTel = createPlanBuilder(makeIr([makeRoute()]), EMPTY_STACK, { syncDispatchSafe: true });
    bTel.setHasTelemetry(true);
    expectCode(() => bTel.seal(), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-05');

    const fb: StageIR = { kind: StageKind.BEFORE, name: 'fb', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const bFb = createPlanBuilder(
      makeIr([makeRoute()], [fb]),
      { guardPreStages: [], rootPreStages: [], postStages: [], fallbackStages: [fb] },
      { syncDispatchSafe: true }
    );
    expectCode(() => bFb.seal(), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-05');
  });

  it('enforces closed metadata extraction edge cases including schemas, unsafe keys, and hostile traps', () => {
    expectCode(() => extractClosedRouteMeta('bad' as never), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-08');

    const closed = extractClosedRouteMeta({
      responseHeaders: {
        200: {
          bad: 'not-object',
          empty: {},
          schemaOnly: { schema: fakeSchema },
          both: { description: 'ok', schema: fakeSchema },
        },
        201: JSON.parse('{"__proto__":{"description":"evil"},"constructor":{"description":"evil2"}}'),
      },
    } as never);
    const schemaOnly = closed?.schemas?.responseHeaders?.[200]?.schemaOnly?.schema;
    const bothSchema = closed?.schemas?.responseHeaders?.[200]?.both?.schema;
    expect(schemaOnly?.['~standard'].validate('v')).toEqual({ value: 'v' });
    expect(closed?.schemas?.responseHeaders?.[200]?.both?.description).toBe('ok');
    expect(bothSchema?.['~standard'].validate('w')).toEqual({ value: 'w' });
    expect(Object.isFrozen(schemaOnly)).toBe(true);
    expect(closed?.schemas?.responseHeaders?.[200]?.bad).toBeUndefined();
    expect(closed?.schemas?.responseHeaders?.[200]?.empty).toBeUndefined();
    expect(closed?.schemas?.responseHeaders?.[201]).toBeUndefined();

    const throwingTags = new Proxy(['a'], {
      getOwnPropertyDescriptor(target, prop) {
        if (prop === '0') throw new Error('tag trap');
        return Object.getOwnPropertyDescriptor(target, prop);
      },
    });
    expectCode(() => extractClosedRouteMeta({ tags: throwingTags } as never), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-08');

    const badSchemaProxy = new Proxy(
      {},
      {
        get() {
          throw new Error('schema trap');
        },
      }
    );
    expect(
      extractClosedRouteMeta({ request: { body: badSchemaProxy } } as never)
    ).toBeUndefined();

    const badKeysProxy = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('keys trap');
        },
      }
    );
    expectCode(
      () => extractClosedRouteMeta({ responses: badKeysProxy } as never),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-08'
    );

    const unsafeClone = JSON.parse('{"__proto__":{"a":1},"ok":true}');
    const sealed = createPlanBuilder(makeIr([makeRoute({ metadata: unsafeClone })]), EMPTY_STACK).seal();
    expect((sealed.ir.routes[0]!.metadata as Record<string, unknown>).ok).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(sealed.ir.routes[0]!.metadata, '__proto__')).toBe(false);

    const arrWithGetter = [1];
    Object.defineProperty(arrWithGetter, 0, {
      get() {
        throw new Error('arr getter');
      },
      enumerable: true,
    });
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ metadata: { list: arrWithGetter } as never })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-08'
    );
  });

  it('detects cycles in arrays, Maps, and Sets and accepts non-cyclic containers', () => {
    const cycArr: unknown[] = [];
    cycArr.push(cycArr);
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ metadata: { arr: cycArr } as never })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-11'
    );

    const cycMapVal = new Map<string, unknown>();
    cycMapVal.set('self', cycMapVal);
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ metadata: { m: cycMapVal } as never })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-11'
    );

    const cycMapKey = new Map<unknown, string>();
    cycMapKey.set(cycMapKey, 'self');
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ metadata: { m: cycMapKey } as never })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-11'
    );

    const cycSet = new Set<unknown>();
    cycSet.add(cycSet);
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ metadata: { s: cycSet } as never })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-11'
    );

    const sharedNode = { id: 1 };
    const nonCyclic = {
      a: sharedNode,
      b: sharedNode,
      arr: [sharedNode, sharedNode],
      m: new Map([[sharedNode, sharedNode]]),
      s: new Set([sharedNode]),
    };
    const sealed = createPlanBuilder(makeIr([makeRoute({ metadata: nonCyclic as never })]), EMPTY_STACK).seal();
    expect(sealed.ir.routes).toHaveLength(1);
    expect(sealed.ir.routes[0]!.metadata).toEqual(nonCyclic);

    const accAuth: Record<string, unknown> = {};
    Object.defineProperty(accAuth, 'authPolicy', {
      enumerable: true,
      get: () => 'public',
    });
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ metadata: accAuth as never })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-08'
    );
  });

  it('rejects malformed stages, invalid effects/capabilities, forbidden skipOnBodyless, and invalid fallback kinds', () => {
    const fn: Middleware = tagStage(async (_c, next) => next(), StageKind.BEFORE);
    const b = createPlanBuilder(makeIr([makeRoute()]), EMPTY_STACK);

    expectCode(() => b.addStage(0, { kind: 999 as never, name: 'badKind', fn }), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-01');
    expectCode(() => b.addStage(0, { kind: StageKind.BEFORE, name: 'badFn', fn: 'nope' as never }), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-01');
    expectCode(() => b.addStage(0, { kind: StageKind.BEFORE, name: 'badEff', fn, effects: -1 as never }), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-08');
    expectCode(() => b.addStage(0, { kind: StageKind.BEFORE, name: 'badCaps', fn, securityCapabilities: 'authn' as never }), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-08');

    const throwingStage = {} as StageIR;
    Object.defineProperty(throwingStage, 'kind', {
      get() {
        throw new Error('stage trap');
      },
    });
    expectCode(() => b.addStage(0, throwingStage), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-08');

    const authnFn = tagSecurityCapabilities(
      tagStageEffects(tagStage(async (_c, next) => next(), StageKind.GUARD), StageEffects.ENFORCES_AUTHN),
      ['authn']
    );
    expectCode(
      () => b.addStage(0, { kind: StageKind.GUARD, name: 'extraCap', fn: authnFn, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn', 'csrf'] }),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-08'
    );
    expectCode(
      () => b.addStage(0, { kind: StageKind.GUARD, name: 'missingCap', fn: authnFn, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: [] }),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-08'
    );
    expectCode(
      () => b.addStage(0, { kind: StageKind.GUARD, name: 'skipGuard', fn: authnFn, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'], skipOnBodyless: true }),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-08'
    );
    expectCode(
      () => b.addGlobalStage('fallback', { kind: StageKind.FILTER, name: 'fbFilter', fn }),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-01'
    );
    expectCode(
      () => b.addGlobalStage('fallback', { kind: StageKind.HANDLER, name: 'fbHandler', fn }),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-01'
    );
  });

  it('checks observeStage, observeAllStages, wrapHandler, addGlobalStage, and strengthenAuthPolicy boundary errors', () => {
    const g0: StageIR = { kind: StageKind.BEFORE, name: 'g0', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const r0: StageIR = { kind: StageKind.BEFORE, name: 'r0', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const p0: StageIR = { kind: StageKind.BEFORE, name: 'p0', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const h: Middleware = () => RESOLVED_PROMISE;
    const hWrap: Middleware = () => RESOLVED_PROMISE;

    const route0 = makeRoute({
      id: 2,
      pattern: '/g',
      acceptQuery: ['q'],
      stages: [g0, r0, { kind: StageKind.HANDLER, name: 'h', fn: h }],
      handler: h,
    });
    const route1 = makeRoute({
      id: 3,
      pattern: '/partial',
      stages: [{ kind: StageKind.HANDLER, name: 'h', fn: h }],
      handler: h,
    });

    const b = createPlanBuilder(makeIr([route0, route1]), {
      guardPreStages: [[], [g0]],
      rootPreStages: [r0],
      postStages: [p0],
      fallbackStages: [g0, r0, p0],
    });

    expectCode(() => b.getRoutePreStageCount(-1), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-01');
    expectCode(() => b.getRoutePreStageCount(99), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-01');
    expectCode(() => b.getOriginStageId({ guardSegment: 99 }, 0), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-01');
    expectCode(() => b.getOriginStageId(0, 99), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-01');
    expectCode(() => b.observeStage(0, 99, (fn) => fn), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-01');
    expectCode(() => b.observeStage('rootPre', 99, (fn) => fn), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-01');
    expectCode(() => b.observeStage(0, 2, () => 'bad' as never), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-01');
    expectCode(() => b.strengthenAuthPolicy(0, 'bogus' as never), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-08');
    expectCode(() => b.wrapHandler(0, () => 'bad' as never), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-01');

    b.wrapHandler(0, (fn) => fn, { name: 'renamedHandler' });
    expect(b.routes[0]!.stages[2]!.name).toBe('renamedHandler');
    expect(b.routes[0]!.acceptQuery).toEqual(['q']);

    b.observeStage(0, 2, () => hWrap);
    expect(b.routes[0]!.handler).toBe(hWrap);

    const postWrap: Middleware = tagStage(async (_c, next) => next(), StageKind.BEFORE);
    b.observeStage('post', 0, () => postWrap);
    expect(b.stackStages.postStages[0]!.fn).toBe(postWrap);

    const g1Add: StageIR = { kind: StageKind.BEFORE, name: 'g1Add', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    b.addGlobalStage({ guardSegment: 1 }, g1Add);
    expect(b.stackStages.guardPreStages[1]).toHaveLength(2);

    b.observeAllStages((fn) => tagStage(async (c, n) => fn(c, n), StageKind.BEFORE));
    const sealed = b.seal();
    expect(sealed.stackStages.guardPreStages[1]![1]!.fn).not.toBe(g1Add.fn);
    expect(stageWrapsOrigin(sealed.stackStages.guardPreStages[1]![1]!.fn, g1Add.fn)).toBe(true);

    const noHandlerRoute = makeRoute({ stages: [r0] });
    const bNoH = createPlanBuilder(makeIr([noHandlerRoute]), EMPTY_STACK);
    expectCode(() => bNoH.wrapHandler(0, (fn) => fn), 'NR_IR_INVARIANT_VIOLATION', 'IR-INV-01');

    const rootOnlyRoute = makeRoute({
      id: 4,
      pattern: '/root-only',
      stages: [r0, { kind: StageKind.HANDLER, name: 'h', fn: h }],
      handler: h,
    });
    const bRoot = createPlanBuilder(makeIr([rootOnlyRoute]), {
      guardPreStages: [],
      rootPreStages: [r0],
      postStages: [],
      fallbackStages: [],
    });
    bRoot.observeStage(0, 0, (fn) => async (c, n) => fn(c, n));
    bRoot.observeAllStages((fn) => async (c, n) => fn(c, n));
    const sRoot = bRoot.seal();
    expect(stageWrapsOrigin(sRoot.ir.routes[0]!.stages[0]!.fn, r0.fn)).toBe(true);
  });

  it('rejects duplicate ids, duplicate routes, invalid params, empty any-method allowHeader, overlapping guards, and bad handler/tier invariants on seal', () => {
    const h: Middleware = () => RESOLVED_PROMISE;
    const other: Middleware = () => RESOLVED_PROMISE;
    const s1: StageIR = { kind: StageKind.BEFORE, name: 's1', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const filter: StageIR = { kind: StageKind.FILTER, name: 'f', fn: tagStage(async (_c, next) => next(), StageKind.FILTER) };

    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ id: 2, pattern: '/a' }), makeRoute({ id: 2, pattern: '/b' })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-01'
    );
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ id: 2, pattern: '/a' }), makeRoute({ id: 3, pattern: '/a' })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-01'
    );
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ caps: -1 as never })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-03'
    );
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ params: [{ name: 'id', segmentIndex: 5 }] })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-02'
    );
    const enumRoute = makeRoute({
      pattern: '/items/:status',
      staticSegments: ['items', null],
      params: [{ name: 'status', segmentIndex: 1, constraint: { kind: 'enum', raw: 'a|b', values: ['a', 'b'] } }],
    });
    const enumSealed = createPlanBuilder(makeIr([enumRoute]), EMPTY_STACK).seal();
    expect(Object.isFrozen((enumSealed.ir.routes[0]!.params[0]!.constraint as { values: readonly string[] }).values)).toBe(true);

    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ isAnyMethod: true, allowHeader: '' })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-04'
    );
    const trailingSlashMount = createPlanBuilder(
      makeIr([makeRoute({ pattern: '/api/v1/items', mountPrefix: '/api/v1///' })]),
      EMPTY_STACK
    ).seal();
    expect(trailingSlashMount.ir.routes[0]!.mountPrefix).toBe('/api/v1///');

    const sharedDup = { kind: StageKind.BEFORE, name: 'dup', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) } as StageIR;
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ stages: [sharedDup, sharedDup] })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-01'
    );
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ stages: [sharedDup, sharedDup, { kind: StageKind.HANDLER, name: 'h', fn: h }], handler: h })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-01'
    );
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ stages: [filter, { kind: StageKind.HANDLER, name: 'h', fn: h }], handler: h })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-01'
    );
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ stages: [{ kind: StageKind.HANDLER, name: 'h', fn: h }, s1], handler: h })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-01'
    );
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ stages: [s1] })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-01'
    );
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ handler: other })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-08'
    );
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ caps: RouteCaps.HAS_ONION_WRAPPER, executionTier: 'route-first-lean' })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-03'
    );
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ caps: RouteCaps.HAS_TELEMETRY, metadata: { trace: false } })]), EMPTY_STACK).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-10'
    );

    const overlapModel = {
      guardSegments: [
        { assignment: { spec: { index: 0, prefixes: ['/api'] }, patterns: undefined, routeIds: new Set([2]) }, preStages: [] },
        { assignment: { spec: { index: 1, prefixes: ['/api'] }, patterns: undefined, routeIds: new Set([2]) }, preStages: [] },
      ],
      rootPreStages: [],
      postStages: [],
      fallbackStages: [],
      hasGlobalFallback: false,
    };
    expectCode(
      () => createPlanBuilder(makeIr([makeRoute({ id: 2, pattern: '/api/x' })]), EMPTY_STACK, { stackModel: overlapModel }).seal(),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-07'
    );
  });

  it('rejects duplicate observer names, preserves tie-break order, wraps non-Error throws, and supports analyze getter methods', () => {
    const order: string[] = [];
    const obsA: PlanObserver = { name: 'a', order: 5, observe: () => order.push('a') };
    const obsB: PlanObserver = { name: 'b', order: 5, observe: () => order.push('b') };
    const analyzer: PlanObserver = {
      name: 'reader',
      order: 1,
      phase: 'analyze',
      observe(b) {
        expect(b.getRoutePreStageCount(0)).toBe(0);
        const id0 = b.getOriginStageId(0, 0);
        expect(id0).toBeGreaterThanOrEqual(0);
        expect(b.getOriginStageId(0, 0)).toBe(id0);
        expect(b.getRouteMeta(0)).toBeUndefined();
      },
    };
    runPlanObservers(makeIr([makeRoute()]), [obsA, obsB, analyzer], { app: {}, stackStages: EMPTY_STACK });
    expect(order).toEqual(['a', 'b']);

    expectCode(
      () => runPlanObservers(makeIr([makeRoute()]), [obsA, { ...obsA }], { app: {}, stackStages: EMPTY_STACK }),
      'NR_IR_PASS_FAILED'
    );

    const err = expectCode(
      () =>
        runPlanObservers(
          makeIr([makeRoute()]),
          [
            {
              name: 'str-throw',
              order: 1,
              observe() {
                throw 'plain-string-error';
              },
            },
          ],
          { app: {}, stackStages: EMPTY_STACK }
        ),
      'NR_IR_PASS_FAILED'
    );
    expect(err.message).toContain('plain-string-error');
  });

  it('permits defense-in-depth and step-up AuthN after prior AuthN and READS_BODY while rejecting unguarded inversions', () => {
    const authnFn = tagSecurityCapabilities(
      tagStageEffects(tagStage(async (_c, next) => next(), StageKind.GUARD), StageEffects.ENFORCES_AUTHN),
      ['authn']
    );
    const authzFn = tagSecurityCapabilities(
      tagStageEffects(tagStage(async (_c, next) => next(), StageKind.GUARD), StageEffects.ENFORCES_AUTHZ),
      ['authz']
    );
    const bodyFn = tagStageEffects(tagStage(async (_c, next) => next(), StageKind.ONION), StageEffects.READS_BODY);
    const h = makeRoute().handler;

    const validStepUp = createPlanBuilder(
      makeIr([
        makeRoute({
          method: 'POST',
          pattern: '/defense-in-depth',
          handler: h,
          stages: [
            {
              kind: StageKind.GUARD,
              name: 'routerAuthn',
              fn: authnFn,
              effects: StageEffects.ENFORCES_AUTHN,
              securityCapabilities: ['authn'],
            },
            {
              kind: StageKind.GUARD,
              name: 'routerAuthz',
              fn: authzFn,
              effects: StageEffects.ENFORCES_AUTHZ,
              securityCapabilities: ['authz'],
            },
            {
              kind: StageKind.ONION,
              name: 'body',
              fn: bodyFn,
              effects: StageEffects.READS_BODY,
            },
            { kind: StageKind.HANDLER, name: 'h', fn: h },
          ],
        }),
      ]),
      EMPTY_STACK
    );
    validStepUp.addStage(
      0,
      {
        kind: StageKind.GUARD,
        name: 'stepUpAuthn',
        fn: authnFn,
        effects: StageEffects.ENFORCES_AUTHN,
        securityCapabilities: ['authn'],
      },
      3
    );
    const sealed = validStepUp.seal();
    expect(sealed.ir.routes[0]?.stages.map((s) => s.name)).toEqual([
      'routerAuthn',
      'routerAuthz',
      'body',
      'stepUpAuthn',
      'h',
    ]);

    const unguardedBodyFirst = createPlanBuilder(
      makeIr([
        makeRoute({
          method: 'POST',
          pattern: '/unguarded-body',
          handler: h,
          stages: [
            {
              kind: StageKind.ONION,
              name: 'body',
              fn: bodyFn,
              effects: StageEffects.READS_BODY,
            },
            { kind: StageKind.HANDLER, name: 'h', fn: h },
          ],
        }),
      ]),
      EMPTY_STACK
    );
    expectCode(
      () =>
        unguardedBodyFirst.addStage(
          0,
          {
            kind: StageKind.GUARD,
            name: 'lateAuthn',
            fn: authnFn,
            effects: StageEffects.ENFORCES_AUTHN,
            securityCapabilities: ['authn'],
          },
          1
        ),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-08'
    );

    const authzWithoutPriorAuthn = createPlanBuilder(
      makeIr([
        makeRoute({
          method: 'POST',
          pattern: '/az-without-an',
          handler: h,
          stages: [
            {
              kind: StageKind.GUARD,
              name: 'authz',
              fn: authzFn,
              effects: StageEffects.ENFORCES_AUTHZ,
              securityCapabilities: ['authz'],
            },
            { kind: StageKind.HANDLER, name: 'h', fn: h },
          ],
        }),
      ]),
      EMPTY_STACK
    );
    expectCode(
      () =>
        authzWithoutPriorAuthn.addStage(
          0,
          {
            kind: StageKind.GUARD,
            name: 'lateAuthn',
            fn: authnFn,
            effects: StageEffects.ENFORCES_AUTHN,
            securityCapabilities: ['authn'],
          },
          1
        ),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-08'
    );

    const rateLimitFn = tagSecurityCapabilities(
      tagStageEffects(tagStage(async (_c, next) => next(), StageKind.BEFORE), StageEffects.RATE_LIMITS),
      ['rate-limit']
    );
    const rateLimitThenBody = createPlanBuilder(
      makeIr([
        makeRoute({
          method: 'POST',
          pattern: '/rl-before-body',
          handler: h,
          stages: [
            {
              kind: StageKind.BEFORE,
              name: 'rateLimit',
              fn: rateLimitFn,
              effects: StageEffects.RATE_LIMITS,
              securityCapabilities: ['rate-limit'],
            },
            {
              kind: StageKind.ONION,
              name: 'body',
              fn: bodyFn,
              effects: StageEffects.READS_BODY,
            },
            { kind: StageKind.HANDLER, name: 'h', fn: h },
          ],
        }),
      ]),
      EMPTY_STACK
    );
    expectCode(
      () =>
        rateLimitThenBody.addStage(
          0,
          {
            kind: StageKind.GUARD,
            name: 'lateAuthn',
            fn: authnFn,
            effects: StageEffects.ENFORCES_AUTHN,
            securityCapabilities: ['authn'],
          },
          2
        ),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-08'
    );

    const rateLimitThenAuthn = createPlanBuilder(
      makeIr([
        makeRoute({
          method: 'POST',
          pattern: '/rl-then-authn',
          handler: h,
          stages: [
            {
              kind: StageKind.BEFORE,
              name: 'rateLimit',
              fn: rateLimitFn,
              effects: StageEffects.RATE_LIMITS,
              securityCapabilities: ['rate-limit'],
            },
            {
              kind: StageKind.GUARD,
              name: 'authn',
              fn: authnFn,
              effects: StageEffects.ENFORCES_AUTHN,
              securityCapabilities: ['authn'],
            },
            { kind: StageKind.HANDLER, name: 'h', fn: h },
          ],
        }),
      ]),
      EMPTY_STACK
    );
    expectCode(
      () =>
        rateLimitThenAuthn.addStage(
          0,
          {
            kind: StageKind.ONION,
            name: 'bodyBeforeAuthn',
            fn: bodyFn,
            effects: StageEffects.READS_BODY,
          },
          1
        ),
      'NR_IR_INVARIANT_VIOLATION',
      'IR-INV-08'
    );
  });
});
