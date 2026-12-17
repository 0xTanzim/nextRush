import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  RouteCaps,
  StageKind,
  type AllowedMethodsResult,
  type CompiledAppIR,
  type CompiledMatcher,
  type CompiledRouteIR,
  type CompiledSlot,
  type Context,
  type ExecutionTier,
  type InlineRouteContract,
  type Middleware,
  type ParamConstraintIR,
  type ParamConstraintKind,
  type ParamDescriptorIR,
  type RouteHandler,
  type StageIR,
  type StageKindValue,
} from '../index';

const middleware: Middleware = () => undefined;
const handler: RouteHandler = () => undefined;

const producerRoute: CompiledRouteIR = {
  id: 2,
  method: 'GET',
  pattern: '/users/:id<int>',
  staticSegments: ['users', null],
  params: [{ name: 'id', segmentIndex: 1, constraint: { kind: 'int', raw: 'int' } }],
  isWildcard: false,
  allowHeader: 'GET, HEAD',
  caps: RouteCaps.NEEDS_PARAMS | RouteCaps.HAS_ONION_WRAPPER,
  executionTier: 'tier1-onion',
  stages: [
    { kind: StageKind.ONION, name: 'middleware', fn: middleware },
    { kind: StageKind.HANDLER, name: 'handler', fn: handler },
  ],
  handler,
  autoHead: true,
};

describe('RouteCaps bit table', () => {
  it('is exactly the published 13-bit table with distinct single bits', () => {
    expect(RouteCaps).toEqual({
      NONE: 0,
      NEEDS_PARAMS: 1,
      NEEDS_QUERY: 2,
      NEEDS_HEADERS: 4,
      NEEDS_COOKIES: 8,
      NEEDS_BODY: 16,
      NEEDS_STATE: 32,
      NEEDS_SIGNAL: 64,
      HAS_ONION_WRAPPER: 128,
      HAS_ASYNC_STAGE: 256,
      HAS_ERROR_BOUNDARY: 512,
      HAS_TELEMETRY: 1024,
      HAS_RESPONSE_SCHEMA: 2048,
      IS_CONSTANT_RESPONSE: 4096,
    });
    const bits = Object.values(RouteCaps).filter((value) => value !== 0);
    expect(new Set(bits).size).toBe(13);
    for (const bit of bits) {
      expect(bit & (bit - 1)).toBe(0);
      expect(bit).toBeGreaterThan(0);
    }
    expect(StageKind).toEqual({
      ONION: 0,
      BEFORE: 1,
      GUARD: 2,
      BODY: 3,
      VALIDATE: 4,
      HANDLER: 5,
      AFTER: 6,
      FILTER: 7,
    });
    expect(Object.values(StageKind)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const kind: StageKindValue = StageKind.HANDLER;
    expect(kind).toBe(5);
    expectTypeOf<StageKindValue>().toEqualTypeOf<0 | 1 | 2 | 3 | 4 | 5 | 6 | 7>();
  });
});

describe('ParamConstraintIR validity', () => {
  it('admits only vetted kinds, requires enum values, forbids values elsewhere, and narrows', () => {
    expectTypeOf<ParamConstraintKind>().toEqualTypeOf<'int' | 'uuid' | 'slug' | 'alpha' | 'alnum' | 'enum'>();
    const int: ParamConstraintIR = { kind: 'int', raw: 'int' };
    const enumConstraint: ParamConstraintIR = { kind: 'enum', raw: 'prod|dev', values: ['prod', 'dev'] };
    expect(int.kind).toBe('int');
    expect(enumConstraint.values).toEqual(['prod', 'dev']);

    const valuesOf = (constraint: ParamConstraintIR): readonly string[] | undefined => {
      if (constraint.kind === 'enum') {
        const values: readonly string[] = constraint.values;
        return values;
      }
      return constraint.values;
    };
    expect(valuesOf(enumConstraint)).toEqual(['prod', 'dev']);
    expect(valuesOf(int)).toBeUndefined();

    // @ts-expect-error enum constraints must carry their values (consumers would never match)
    const enumWithoutValues: ParamConstraintIR = { kind: 'enum', raw: 'prod|dev' };
    expect(enumWithoutValues.kind).toBe('enum');
    // @ts-expect-error values are only valid on the enum branch (consumers ignore them)
    const intWithValues: ParamConstraintIR = { kind: 'int', raw: 'int', values: ['1'] };
    expect(intWithValues.kind).toBe('int');
    // @ts-expect-error regex is not a vetted ParamConstraintKind
    const unknownKind: ParamConstraintIR = { kind: 'regex', raw: '\\d+' };
    expect(unknownKind.kind).toBe('regex');
  });
});

describe('ParamDescriptorIR and StageIR', () => {
  it('requires descriptor fields and stage fn, and rejects kinds outside StageKindValue', () => {
    expectTypeOf<ParamDescriptorIR['segmentIndex']>().toEqualTypeOf<number>();

    const stage: StageIR = { kind: StageKind.GUARD, name: 'guard', fn: middleware, skipOnBodyless: true };
    expect(stage.kind).toBe(StageKind.GUARD);
    expect(stage.fn).toBe(middleware);
    expectTypeOf<StageIR['fn']>().toEqualTypeOf<Middleware>();

    // @ts-expect-error StageIR.fn is required
    const missingFn: StageIR = { kind: StageKind.HANDLER, name: 'handler' };
    expect(missingFn.kind).toBe(StageKind.HANDLER);
    // @ts-expect-error 99 is not a StageKindValue
    const badKind: StageIR = { kind: 99, name: 'x', fn: middleware };
    expect(badKind.kind).toBe(99);
    // @ts-expect-error kind is numeric, not a string tag
    const badStringKind: StageIR = { kind: 'handler', name: 'x', fn: middleware };
    expect(badStringKind.kind).toBe('handler');
  });
});

describe('ExecutionTier', () => {
  it('is exactly the six published tiers and rejects others', () => {
    expectTypeOf<ExecutionTier>().toEqualTypeOf<
      'bun-native' | 'static-template' | 'route-first-lean' | 'tier2-aot' | 'tier1-direct' | 'tier1-onion'
    >();
    // @ts-expect-error tier9 is not an ExecutionTier
    const bad: ExecutionTier = 'tier9';
    expect(bad).toBe('tier9');
  });
});

describe('CompiledRouteIR producer shape', () => {
  it('accepts the exact field set router/core producers emit and rejects missing or invalid fields', () => {
    expect(producerRoute.id).toBe(2);
    expect(producerRoute.pattern).toBe('/users/:id<int>');
    expect(producerRoute.staticSegments).toEqual(['users', null]);
    expect(producerRoute.params).toEqual([
      { name: 'id', segmentIndex: 1, constraint: { kind: 'int', raw: 'int' } },
    ]);
    expect(producerRoute.caps).toBe(RouteCaps.NEEDS_PARAMS | RouteCaps.HAS_ONION_WRAPPER);
    expect(producerRoute.handler).toBe(handler);
    expect(producerRoute.stages[1]?.fn).toBe(handler);
    expect(producerRoute.mountPrefix).toBeUndefined();
    expect(producerRoute.metadata).toBeUndefined();

    // @ts-expect-error handler is required
    const missingHandler: CompiledRouteIR = { ...producerRoute, handler: undefined };
    expect(missingHandler.handler).toBeUndefined();
    // @ts-expect-error stages is required
    const missingStages: CompiledRouteIR = { id: 2, method: 'GET', pattern: '/x' };
    expect(missingStages.pattern).toBe('/x');
    // @ts-expect-error FETCH is not an HttpMethod
    const badMethod: CompiledRouteIR = { ...producerRoute, method: 'FETCH' };
    expect(badMethod.method).toBe('FETCH');
  });

  it('is in-memory only: JSON round-trip drops handler and stage functions exactly', () => {
    const revived = JSON.parse(JSON.stringify(producerRoute)) as Record<string, unknown>;
    expect(revived['handler']).toBeUndefined();
    const stages = revived['stages'] as Array<Record<string, unknown>>;
    expect(stages).toHaveLength(2);
    expect(stages[0]?.['fn']).toBeUndefined();
    expect(stages[0]?.['kind']).toBe(StageKind.ONION);
    expect(revived['caps']).toBe(producerRoute.caps);
    expect(revived['params']).toEqual([
      { name: 'id', segmentIndex: 1, constraint: { kind: 'int', raw: 'int' } },
    ]);
  });
});

describe('CompiledSlot / CompiledMatcher / CompiledAppIR consumer composition', () => {
  it('slot, matcher and app IR compose around the producer route by identity', async () => {
    let seen: Context | undefined;
    const slot: CompiledSlot = {
      route: producerRoute,
      exec: async (ctx) => {
        seen = ctx;
      },
    };
    const ctx = { marker: true } as unknown as Context;
    await slot.exec(ctx);
    expect(seen).toBe(ctx);
    expect(slot.route).toBe(producerRoute);

    const matcher: CompiledMatcher = {
      match: (method, path) =>
        method === 'GET' && path === '/users/42' ? { route: producerRoute, params: { id: '42' } } : null,
      findAllowed: (): AllowedMethodsResult => ({ allowed: ['GET'], allowHeader: 'GET, HEAD' }),
    };
    const hit = matcher.match('GET', '/users/42');
    expect(hit?.route).toBe(producerRoute);
    expect(hit?.params).toEqual({ id: '42' });
    expect(matcher.match('POST', '/users/42')).toBeNull();
    expect(matcher.match('GET', '/other')).toBeNull();
    expect(matcher.findAllowed('/users/42')).toEqual({ allowed: ['GET'], allowHeader: 'GET, HEAD' });
    expectTypeOf<CompiledMatcher['match']>().toEqualTypeOf<
      (method: import('../index').HttpMethod, path: string) => import('../index').CompiledRouteMatch | null
    >();

    const ir: CompiledAppIR = {
      irSchemaVersion: 1,
      routes: [producerRoute],
      fallbackStages: [{ kind: StageKind.ONION, name: 'fallback', fn: middleware }],
      hasTelemetry: false,
      isProduction: true,
      strict: false,
      caseSensitive: true,
    };
    expect(ir.routes[0]).toBe(producerRoute);
    expect(ir.irSchemaVersion).toBe(1);
    expect(ir.caseSensitive).toBe(true);
    // @ts-expect-error irSchemaVersion is required
    const badIr: CompiledAppIR = { ...ir, irSchemaVersion: undefined };
    expect(badIr.irSchemaVersion).toBeUndefined();
  });
});

describe('InlineRouteContract', () => {
  it('accepts documented optional fields and trace string/false, rejects trace:true and unknown visibility', () => {
    const contract: InlineRouteContract = {
      statusCode: 201,
      summary: 'Create user',
      visibility: 'public',
      acceptQuery: ['dryRun'],
      trace: 'route.create',
    };
    expect(contract.trace).toBe('route.create');
    expect(contract.visibility).toBe('public');
    const untraced: InlineRouteContract = { trace: false };
    expect(untraced.trace).toBe(false);
    // @ts-expect-error trace accepts only false or a string label
    const badTrace: InlineRouteContract = { trace: true };
    expect(badTrace.trace).toBe(true);
    // @ts-expect-error visibility is public or internal only
    const badVisibility: InlineRouteContract = { visibility: 'private' };
    expect(badVisibility.visibility).toBe('private');
  });
});
