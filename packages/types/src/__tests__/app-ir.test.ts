import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  AllowedMethodsResult,
  CompiledAppIR,
  CompiledMatcher,
  CompiledRouteIR,
  CompiledSlot,
  Context,
  ExecutionTier,
  InlineRouteContract,
  Middleware,
  ParamConstraintIR,
  ParamConstraintKind,
  ParamDescriptorIR,
  RouteHandler,
  StageIR,
  StageKindValue,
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
  caps: 1 | 2,
  executionTier: 'tier1-onion',
  stages: [
    { kind: 0, name: 'middleware', fn: middleware },
    { kind: 5, name: 'handler', fn: handler },
  ],
  handler,
  autoHead: true,
};

describe('StageKindValue union', () => {
  it('is exactly the contiguous literal union 0..7', () => {
    const kind: StageKindValue = 5;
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

    const stage: StageIR = { kind: 2, name: 'guard', fn: middleware, skipOnBodyless: true };
    expect(stage.kind).toBe(2);
    expect(stage.fn).toBe(middleware);
    expectTypeOf<StageIR['fn']>().toEqualTypeOf<Middleware>();

    // @ts-expect-error StageIR.fn is required
    const missingFn: StageIR = { kind: 5, name: 'handler' };
    expect(missingFn.kind).toBe(5);
    // @ts-expect-error 99 is not a StageKindValue
    const badKind: StageIR = { kind: 99, name: 'x', fn: middleware };
    expect(badKind.kind).toBe(99);
    // @ts-expect-error kind is numeric, not a string tag
    const badStringKind: StageIR = { kind: 'handler', name: 'x', fn: middleware };
    expect(badStringKind.kind).toBe('handler');
  });
});

describe('ExecutionTier', () => {
  it('is exactly the three active tiers and rejects others', () => {
    expectTypeOf<ExecutionTier>().toEqualTypeOf<
      'route-first-lean' | 'tier1-direct' | 'tier1-onion'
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
    expect(producerRoute.caps).toBe(3);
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
    const stages = revived['stages'] as Record<string, unknown>[];
    expect(stages).toHaveLength(2);
    expect(stages[0]?.['fn']).toBeUndefined();
    expect(stages[0]?.['kind']).toBe(0);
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
      irSchemaVersion: 2,
      routes: [producerRoute],
      fallbackStages: [{ kind: 0, name: 'fallback', fn: middleware }],
      hasTelemetry: false,
      isProduction: true,
      strict: false,
      caseSensitive: true,
    };
    expect(ir.routes[0]).toBe(producerRoute);
    expect(ir.irSchemaVersion).toBe(2);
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
