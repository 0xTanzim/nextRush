import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CURRENT_IR_SCHEMA_VERSION,
  IR_COMPILER_VERSION,
  MIDDLEWARE_META,
  StageEffects,
  StageKind,
  tagSecurityCapabilities,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type {
  CompiledAppIR,
  CompiledRouteIR,
  ExecutionTier,
  HttpMethod,
  Middleware,
  ParamDescriptorIR,
  RouteHandler,
  RouteMetadata,
  SourceOrigin,
  StageIR,
  StageKindValue,
  StandardSchemaV1,
} from '@nextrush/types';
import {
  canonicalJson,
  classifyStageEpistemicState,
  projectMetadataValue,
  readRouteAuthPolicy,
  effectBitNames,
  projectRoute,
  projectStage,
  projectStandardSchema,
  stageKindName,
  toSemanticProjection,
} from '../semantic-projection';
import {
  computeModelHash,
  computePlanHash,
  computeRouteSemanticHash,
  computeSemanticHash,
} from '../model-hash';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const EFFECT_MASKS = Object.values(StageEffects).filter(
  (value): value is number => typeof value === 'number' && value > 0
);
const STAGE_KINDS = Object.values(StageKind) as readonly StageKindValue[];

function makeMiddleware(_label: string): Middleware {
  return () => {};
}

function makeHandler(label: string): RouteHandler {
  return makeMiddleware(label);
}

function withMeta(fn: Middleware, meta: unknown): Middleware {
  (fn as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = meta;
  return fn;
}

interface StageSpec {
  readonly kind?: StageKindValue;
  readonly name?: string;
  readonly fn?: Middleware;
  readonly effects?: number;
  readonly skipOnBodyless?: boolean;
  readonly category?: string;
  readonly securityCapabilities?: readonly string[];
}

function makeStage(spec: StageSpec = {}): StageIR {
  const kind = spec.kind ?? StageKind.HANDLER;
  const name = spec.name ?? 'stage';
  return {
    kind,
    name,
    fn: spec.fn ?? makeMiddleware(name),
    ...(spec.effects !== undefined ? { effects: spec.effects } : {}),
    ...(spec.skipOnBodyless !== undefined ? { skipOnBodyless: spec.skipOnBodyless } : {}),
    ...(spec.category !== undefined ? { category: spec.category } : {}),
    ...(spec.securityCapabilities !== undefined ? { securityCapabilities: spec.securityCapabilities } : {}),
  } as StageIR;
}

interface RouteSpec {
  readonly id?: number;
  readonly method?: HttpMethod;
  readonly pattern: string;
  readonly mountPrefix?: string;
  readonly params?: readonly ParamDescriptorIR[];
  readonly isWildcard?: boolean;
  readonly allowHeader?: string;
  readonly caps?: number;
  readonly executionTier?: ExecutionTier;
  readonly stages?: readonly StageIR[];
  readonly handler?: RouteHandler;
  readonly metadata?: RouteMetadata;
  readonly origin?: SourceOrigin;
  readonly autoHead?: boolean;
}

function makeRoute(spec: RouteSpec): CompiledRouteIR {
  const params = spec.params ?? [];
  const handler = spec.handler ?? makeHandler(spec.pattern);
  return {
    id: spec.id ?? 0,
    method: spec.method ?? 'GET',
    pattern: spec.pattern,
    ...(spec.mountPrefix !== undefined ? { mountPrefix: spec.mountPrefix } : {}),
    staticSegments: [],
    params,
    isWildcard: spec.isWildcard ?? false,
    allowHeader: spec.allowHeader ?? 'GET, HEAD',
    caps: spec.caps ?? 0,
    executionTier: spec.executionTier ?? 'tier1-direct',
    stages: spec.stages ?? [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
    handler,
    ...(spec.metadata !== undefined ? { metadata: spec.metadata } : {}),
    ...(spec.origin !== undefined ? { origin: spec.origin } : {}),
    autoHead: spec.autoHead ?? false,
  };
}

function makeIr(
  routes: readonly CompiledRouteIR[],
  overrides: Partial<Omit<CompiledAppIR, 'routes'>> = {}
): CompiledAppIR {
  return {
    irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    routes,
    fallbackStages: [],
    hasTelemetry: false,
    isProduction: false,
    strict: false,
    caseSensitive: true,
    ...overrides,
  };
}

interface StandardSchemaSpec {
  readonly vendor?: string;
  readonly version?: number;
  readonly jsonSchema?: unknown;
  readonly internal?: unknown;
  readonly onValidate?: () => void;
}

function makeStandardSchema(spec: StandardSchemaSpec = {}): StandardSchemaV1 {
  const std: Record<string, unknown> = {
    validate: () => {
      spec.onValidate?.();
      throw new Error('validate() must never be invoked during projection');
    },
  };
  if (spec.vendor !== undefined) std.vendor = spec.vendor;
  if (spec.version !== undefined) std.version = spec.version;
  if (spec.jsonSchema !== undefined) std.jsonSchema = spec.jsonSchema;
  if (spec.internal !== undefined) std.internal = spec.internal;
  return { '~standard': std } as unknown as StandardSchemaV1;
}

function objectFromEntries(entries: readonly (readonly [string, unknown])[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of entries) out[key] = value;
  return out;
}

function sampleStandardSchema(onValidate?: () => void): StandardSchemaV1 {
  return makeStandardSchema({
    vendor: 'acme',
    version: 1,
    jsonSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
    },
    internal: { recursive: true },
    onValidate,
  });
}

function sampleIr(): CompiledAppIR {
  const body = sampleStandardSchema();
  const stageA = makeStage({
    kind: StageKind.GUARD,
    name: 'auth',
    fn: withMeta(makeMiddleware('auth'), { name: 'auth', category: 'security' }),
    effects: StageEffects.ENFORCES_AUTHN,
  });
  const stageB = makeStage({
    kind: StageKind.VALIDATE,
    name: 'validate-body',
    effects: StageEffects.VALIDATES_INPUT,
  });
  const stageHandler = makeStage({
    kind: StageKind.HANDLER,
    name: 'handler',
    fn: makeHandler('handler'),
  });
  const staticRoute = makeRoute({
    id: 1,
    method: 'GET',
    pattern: '/users',
    caps: 1,
    stages: [stageA, stageB, stageHandler],
    metadata: {
      request: { body },
      authPolicy: 'authenticated',
      summary: 'List users',
    },
    origin: { file: 'routes.ts', line: 10, column: 3 },
  });
  const dynamicRoute = makeRoute({
    id: 2,
    method: 'POST',
    pattern: '/users/:id',
    params: [{ name: 'id', segmentIndex: 1, constraint: { kind: 'int', raw: 'int' } }],
    caps: 33,
    stages: [stageB, stageHandler],
    autoHead: true,
  });
  return makeIr([dynamicRoute, staticRoute], {
    hasTelemetry: true,
    isProduction: true,
    strict: true,
    caseSensitive: true,
    fallbackStages: [stageA, stageHandler],
  });
}

function nestedObject(depth: number): unknown {
  let value: unknown = 'leaf';
  for (let i = 0; i < depth; i++) value = { nested: value };
  return value;
}

describe('canonicalJson', () => {
  it('sorts object keys deterministically and handles root and array nullish values', () => {
    expect(canonicalJson({ b: 1, a: 2, c: { z: 1, y: 2 } })).toBe(
      '{"a":2,"b":1,"c":{"y":2,"z":1}}'
    );
    expect(canonicalJson(undefined)).toBe('null');
    expect(canonicalJson(() => undefined)).toBe('null');
    expect(canonicalJson(Symbol('s'))).toBe('null');
    expect(canonicalJson([undefined, () => undefined, Symbol('s'), 1])).toBe(
      '[null,null,null,1]'
    );
    expect(canonicalJson({ keep: 1, omitUndefined: undefined, omitFunction: () => 1, omitSymbol: Symbol('s') })).toBe(
      '{"keep":1}'
    );
  });

  it('serializes bigint, dates, regexps, sets, and maps stably', () => {
    expect(canonicalJson(12345678901234567890n)).toBe('"12345678901234567890n"');
    expect(canonicalJson(new Date('2026-12-19T01:02:03.456Z'))).toBe(
      '["Date","2026-12-19T01:02:03.456Z"]'
    );
    expect(canonicalJson(new Date(Number.NaN))).toBe('["Date","Invalid Date"]');
    expect(canonicalJson(/ab+c/gi)).toBe('["RegExp","ab+c","gi"]');
    expect(canonicalJson(new Set([2, 1, 3]))).toBe('["Set",[1,2,3]]');
    expect(canonicalJson(new Set([{ b: 1, a: 2 }, { a: 1 }]))).toBe(
      '["Set",[{"a":1},{"a":2,"b":1}]]'
    );
    expect(canonicalJson(new Map([['b', 2], ['a', 1]]))).toBe(
      '["Map",[["a",1],["b",2]]]'
    );
  });

  it('emits circular, depth, and safe property read sentinels', () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    expect(canonicalJson(circular)).toBe('{"a":1,"self":["$circular"]}');
    expect(canonicalJson({ self: '[CIRCULAR]' })).not.toBe(canonicalJson(circular));
    expect(canonicalJson(nestedObject(20))).toContain('"[MAX_DEPTH]"');

    const hostile = {};
    Object.defineProperty(hostile, 'bad', {
      enumerable: true,
      get() {
        throw new Error('getter failure');
      },
    });
    expect(canonicalJson(hostile)).toBe('{"bad":"[UNSERIALIZABLE]"}');

    const hostileKeys = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('ownKeys failure');
        },
      }
    );
    expect(canonicalJson(hostileKeys)).toBe('"[UNSERIALIZABLE]"');
    const projectedHostile = projectRoute(
      makeRoute({ id: 99, method: 'GET', pattern: '/hostile', metadata: hostileKeys as unknown as RouteMetadata })
    );
    expect(projectedHostile.metadata).toBe('[UNSERIALIZABLE]');
    expect(canonicalJson(projectedHostile.metadata)).toBe('"[UNSERIALIZABLE]"');
  });
});

describe('StandardSchemaV1 projection', () => {
  it('projects schemas without invoking validate and preserves safe jsonSchema only', () => {
    let validateCalls = 0;
    const schema = makeStandardSchema({
      vendor: 'acme',
      version: 1,
      jsonSchema: { type: 'object', properties: { z: { type: 'string' }, a: { type: 'number' } } },
      internal: { validate: () => false, nested: { validate: () => false } },
      onValidate: () => {
        validateCalls += 1;
      },
    });
    (schema as unknown as Record<string, unknown>).self = schema;

    expect(projectStandardSchema(schema)).toEqual({
      $standardSchema: true,
      vendor: 'acme',
      version: 1,
      jsonSchema: { type: 'object', properties: { z: { type: 'string' }, a: { type: 'number' } } },
    });
    expect(validateCalls).toBe(0);
    expect(() => canonicalJson(schema)).not.toThrow();
    expect(canonicalJson(schema)).toContain('"$standardSchema":true');
    expect(validateCalls).toBe(0);
  });

  it('omits jsonSchema with functions and rejects non-V1 or vendorless Standard Schemas', () => {
    const withFunctionSchema = makeStandardSchema({
      vendor: 'vendor-x',
      version: 1,
      jsonSchema: { type: 'object', nested: { handler: () => undefined } },
    });
    expect(projectStandardSchema(withFunctionSchema)).toEqual({
      $standardSchema: true,
      vendor: 'vendor-x',
      version: 1,
    });

    expect(projectStandardSchema(makeStandardSchema({ vendor: 'vendor-x', version: 2 }))).toBeUndefined();
    expect(projectStandardSchema(makeStandardSchema({}))).toBeUndefined();
  });

  it('never invokes validate, survives circular internals, and hashes deterministically', () => {
    let validateCalls = 0;
    const internal: Record<string, unknown> = {};
    internal.self = internal;
    const schemaA = makeStandardSchema({
      vendor: 'acme',
      version: 1,
      jsonSchema: { type: 'object', nested: internal },
      internal,
      onValidate: () => {
        validateCalls += 1;
      },
    });
    const schemaB = makeStandardSchema({
      vendor: 'acme',
      version: 1,
      jsonSchema: { nested: internal, type: 'object' },
      internal,
      onValidate: () => {
        validateCalls += 1;
      },
    });
    (schemaA as unknown as Record<string, unknown>).cycle = schemaA;
    (schemaB as unknown as Record<string, unknown>).cycle = schemaB;

    const routeA = makeRoute({
      id: 9,
      method: 'POST',
      pattern: '/items',
      metadata: { request: { body: schemaA } },
    });
    const routeB = makeRoute({
      id: 9,
      method: 'POST',
      pattern: '/items',
      metadata: { request: { body: schemaB } },
    });
    const hashA = computeSemanticHash(makeIr([routeA]));
    const hashB = computeSemanticHash(makeIr([routeB]));

    expect(validateCalls).toBe(0);
    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(SHA256_HEX_RE);
  });
});

describe('semantic projection helpers', () => {
  it('maps stage kinds and sorted effect bit names with unknown fallbacks', () => {
    for (const [name, value] of Object.entries(StageKind)) {
      expect(stageKindName(value)).toBe(name);
    }
    expect(stageKindName(9999)).toBe('UNKNOWN');

    expect(effectBitNames(StageEffects.NONE)).toEqual([]);
    const mask = StageEffects.PARSES_IDENTITY | StageEffects.VALIDATES_INPUT | StageEffects.READS_BODY;
    const names = effectBitNames(mask);
    expect(names).toEqual([...names].sort());
    expect(names).toEqual(['PARSES_IDENTITY', 'READS_BODY', 'VALIDATES_INPUT']);
  });

  it('classifies epistemic states from effects, validate kind, and middleware metadata', () => {
    expect(classifyStageEpistemicState(makeStage({ kind: StageKind.VALIDATE, name: 'v' }))).toBe(
      'opaque'
    );
    expect(
      classifyStageEpistemicState(
        makeStage({ kind: StageKind.VALIDATE, name: 'v', effects: 0 })
      )
    ).toBe('opaque');

    const taggedMeta = makeStage({
      kind: StageKind.GUARD,
      name: 'auth',
      effects: StageEffects.ENFORCES_AUTHN,
      fn: withMeta(tagStageEffects(makeMiddleware('auth'), StageEffects.ENFORCES_AUTHN), { name: 'auth' }),
    });
    expect(classifyStageEpistemicState(taggedMeta)).toBe('enforced');

    expect(
      classifyStageEpistemicState(
        makeStage({
          kind: StageKind.GUARD,
          name: 'null-meta',
          effects: StageEffects.ENFORCES_AUTHN,
          fn: withMeta(makeMiddleware('null-meta'), null),
        })
      )
    ).toBe('declared');

    expect(
      classifyStageEpistemicState(
        makeStage({
          kind: StageKind.VALIDATE,
          name: 'body-validator',
          effects: StageEffects.VALIDATES_INPUT,
          fn: tagStageEffects(makeMiddleware('body-validator'), StageEffects.VALIDATES_INPUT),
        })
      )
    ).toBe('enforced');

    const taggedFn = tagStageEffects(makeMiddleware('rate-limit'), StageEffects.RATE_LIMITS);
    expect(
      classifyStageEpistemicState(
        makeStage({
          kind: StageKind.GUARD,
          name: 'rate-limit',
          effects: StageEffects.RATE_LIMITS,
          fn: taggedFn,
        })
      )
    ).toBe('declared');
  });

  it('projects stage and route while stripping live function pointers', () => {
    const stage = makeStage({
      kind: StageKind.GUARD,
      name: 'auth',
      effects: StageEffects.ENFORCES_AUTHN,
      fn: tagStageEffects(makeMiddleware('auth'), StageEffects.ENFORCES_AUTHN),
      skipOnBodyless: true,
    });
    const projectedStage = projectStage(stage);
    expect(projectedStage).toEqual({
      kind: StageKind.GUARD,
      kindName: stageKindName(StageKind.GUARD),
      name: 'auth',
      effects: StageEffects.ENFORCES_AUTHN,
      effectNames: ['ENFORCES_AUTHN'],
      securityCapabilities: ['authn'],
      epistemicState: 'declared',
      skipOnBodyless: true,
    });
    expect('fn' in projectedStage).toBe(false);

    const routeStage = makeStage({ kind: StageKind.HANDLER, name: 'handler' });
    const schema = sampleStandardSchema();
    const route = makeRoute({
      id: 11,
      method: 'GET',
      pattern: '/users',
      stages: [stage, routeStage],
      metadata: {
        request: { body: schema },
        authPolicy: 'authorized',
        summary: 'List users',
      },
      origin: { file: 'routes.ts', line: 12 },
      autoHead: true,
      caps: 5,
    });
    const projectedRoute = projectRoute(route);
    expect('handler' in projectedRoute).toBe(false);
    expect(projectedRoute.stages).toHaveLength(2);
    expect('fn' in (projectedRoute.stages[0] ?? {})).toBe(false);
    expect(projectedRoute.stages.map((s) => s.name)).toEqual(['auth', 'handler']);
    expect(projectedRoute.authPolicy).toBe('authorized');
    expect(projectedRoute.autoHead).toBe(true);
    expect(projectedRoute.mountPrefix).toBeUndefined();
    expect(projectedRoute.origin).toEqual({ file: 'routes.ts', line: 12 });
    expect(projectedRoute.metadata).toEqual({
      authPolicy: 'authorized',
      request: {
        body: {
          $standardSchema: true,
          vendor: 'acme',
          version: 1,
          jsonSchema: {
            properties: { name: { type: 'string' } },
            type: 'object',
          },
        },
      },
      summary: 'List users',
    });
  });

  it('uses route.metadata.authPolicy as the canonical policy field', () => {
    const projected = projectRoute({
      ...makeRoute({ pattern: '/policy' }),
      authPolicy: 'public',
      metadata: { authPolicy: 'authenticated' },
    } as CompiledRouteIR & { authPolicy: string });
    expect(projected.authPolicy).toBe('authenticated');
  });

  it('partitions static routes sorted by pattern and method while preserving dynamic and fallback order', () => {
    const fallbackA = makeStage({ kind: StageKind.ONION, name: 'fallback-a' });
    const fallbackB = makeStage({ kind: StageKind.HANDLER, name: 'fallback-b' });
    const staticB = makeRoute({ id: 1, method: 'GET', pattern: '/b' });
    const staticA = makeRoute({ id: 2, method: 'GET', pattern: '/a' });
    const staticAPost = makeRoute({ id: 3, method: 'POST', pattern: '/a' });
    const dynamicB = makeRoute({
      id: 4,
      method: 'GET',
      pattern: '/items/:id',
      params: [{ name: 'id', segmentIndex: 1 }],
    });
    const dynamicA = makeRoute({
      id: 5,
      method: 'GET',
      pattern: '/files/*',
      isWildcard: true,
    });

    const projection = toSemanticProjection(
      makeIr([staticB, dynamicB, staticAPost, staticA, dynamicA], {
        fallbackStages: [fallbackA, fallbackB],
      })
    );

    expect(projection.irSchemaVersion).toBe(CURRENT_IR_SCHEMA_VERSION);
    expect(projection.staticRoutes.map((r) => `${r.method} ${r.pattern}`)).toEqual([
      'GET /a',
      'POST /a',
      'GET /b',
    ]);
    expect(projection.dynamicRoutes.map((r) => `${r.pattern} ${r.method}`)).toEqual([
      '/files/* GET',
      '/items/:id GET',
    ]);
    expect(projection.fallbackStages.map((s) => s.name)).toEqual([
      'fallback-a',
      'fallback-b',
    ]);
  });
});

describe('semantic, plan, model, and route hashes', () => {
  it('emits lowercase 64-character SHA-256 hex digests', () => {
    const ir = sampleIr();
    const route = ir.routes[0];
    if (!route) throw new Error('expected route');
    const projected = projectRoute(route);

    expect(computeSemanticHash(ir)).toMatch(SHA256_HEX_RE);
    expect(computePlanHash(ir)).toMatch(SHA256_HEX_RE);
    expect(computeModelHash(ir)).toMatch(SHA256_HEX_RE);
    expect(computeRouteSemanticHash(route)).toMatch(SHA256_HEX_RE);
    expect(computeRouteSemanticHash(projected)).toMatch(SHA256_HEX_RE);
  });

  it('computes route semantic hash identically for compiled and already projected routes', () => {
    const route = sampleIr().routes[0];
    if (!route) throw new Error('expected route');
    const projected = projectRoute(route);
    expect(computeRouteSemanticHash(route)).toBe(computeRouteSemanticHash(projected));
    expect(computeRouteSemanticHash(projected)).toBe(
      computeRouteSemanticHash({ ...projected })
    );
  });

  it('delegates model hash to the semantic hash', () => {
    const ir = sampleIr();
    expect(computeModelHash(ir)).toBe(computeSemanticHash(ir));
  });

  it('ignores live closure identity changes while stripping function pointers', () => {
    const stageA = makeStage({
      kind: StageKind.GUARD,
      name: 'guard',
      effects: StageEffects.ENFORCES_AUTHZ,
      fn: withMeta(makeMiddleware('closure-a'), { name: 'guard' }),
    });
    const stageB = makeStage({
      kind: StageKind.GUARD,
      name: 'guard',
      effects: StageEffects.ENFORCES_AUTHZ,
      fn: withMeta(makeMiddleware('closure-b'), { name: 'guard' }),
    });
    const routeA = makeRoute({
      id: 1,
      method: 'GET',
      pattern: '/secure',
      stages: [stageA, makeStage({ kind: StageKind.HANDLER, name: 'handler', fn: makeHandler('h-a') })],
      handler: makeHandler('route-handler-a'),
    });
    const routeB = makeRoute({
      id: 1,
      method: 'GET',
      pattern: '/secure',
      stages: [stageB, makeStage({ kind: StageKind.HANDLER, name: 'handler', fn: makeHandler('h-b') })],
      handler: makeHandler('route-handler-b'),
    });

    const hashA = computeSemanticHash(makeIr([routeA]));
    const hashB = computeSemanticHash(makeIr([routeB]));
    expect(hashA).toBe(hashB);
    expect(computeRouteSemanticHash(routeA)).toBe(computeRouteSemanticHash(routeB));
  });

  it('swapping two distinct stages on a route always changes the semantic hash', async () => {
    await fc.assert(
      fc.property(
        fc.string({ maxLength: 12 }),
        fc.constantFrom(...STAGE_KINDS),
        fc.constantFrom(...STAGE_KINDS),
        fc.constantFrom(...EFFECT_MASKS),
        fc.constantFrom(...EFFECT_MASKS),
        fc.boolean(),
        (suffix, kindA, kindB, effectsA, effectsB, skipA) => {
          const stageA = makeStage({
            kind: kindA,
            name: `stage-a:${suffix}`,
            effects: effectsA,
            skipOnBodyless: skipA,
          });
          const stageB = makeStage({
            kind: kindB,
            name: `stage-b:${suffix}`,
            effects: effectsB,
          });
          const handlerStage = makeStage({
            kind: StageKind.HANDLER,
            name: 'handler',
            fn: makeHandler(suffix),
          });
          const routeA = makeRoute({
            id: 1,
            method: 'POST',
            pattern: '/process',
            stages: [stageA, stageB, handlerStage],
          });
          const routeB = makeRoute({
            id: 1,
            method: 'POST',
            pattern: '/process',
            stages: [stageB, stageA, handlerStage],
          });

          expect(computeSemanticHash(makeIr([routeA]))).not.toBe(
            computeSemanticHash(makeIr([routeB]))
          );
        }
      ),
      { seed: 600301, numRuns: 80 }
    );
  });

  it('reordering disjoint static routes always preserves semantic and plan hashes', async () => {
    const staticRouteArb = fc.uniqueArray(
      fc.record({
        segment: fc.stringMatching(/^[a-z]{1,10}$/),
        method: fc.constantFrom('GET', 'POST', 'PUT'),
      }),
      {
        minLength: 2,
        maxLength: 5,
        selector: (entry) => `${entry.method}:${entry.segment}`,
      }
    );

    await fc.assert(
      fc.property(staticRouteArb, (specs) => {
        const routes = specs.map((spec, index) =>
          makeRoute({
            id: index,
            method: spec.method,
            pattern: `/${spec.segment}`,
            stages: [makeStage({ kind: StageKind.HANDLER, name: 'handler', fn: makeHandler(spec.segment) })],
            handler: makeHandler(`${spec.segment}-closure`),
          })
        );
        const reversed = [...routes].reverse();
        const firstRoute = routes[0];
        if (!firstRoute) throw new Error('expected first route');
        const rotated = [...routes.slice(1), firstRoute];

        expect(computeSemanticHash(makeIr(reversed))).toBe(computeSemanticHash(makeIr(routes)));
        expect(computeSemanticHash(makeIr(rotated))).toBe(computeSemanticHash(makeIr(routes)));
        expect(computePlanHash(makeIr(reversed))).toBe(computePlanHash(makeIr(routes)));
        expect(computePlanHash(makeIr(rotated))).toBe(computePlanHash(makeIr(routes)));
      }),
      { seed: 600301, numRuns: 80 }
    );
  });

  it('reordering two distinct dynamic or wildcard routes preserves canonical hashes', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 12 }), fc.boolean(), (suffix, wildcard) => {
        const routeA = makeRoute({
          id: 1,
          method: 'GET',
          pattern: `/items/:id-${suffix}`,
          params: [{ name: 'id', segmentIndex: 1 }],
          isWildcard: wildcard,
        });
        const routeB = makeRoute({
          id: 2,
          method: 'GET',
          pattern: `/files/:id-${suffix}`,
          params: [{ name: 'id', segmentIndex: 1 }],
          isWildcard: !wildcard,
        });

        expect(computeSemanticHash(makeIr([routeA, routeB]))).toBe(
          computeSemanticHash(makeIr([routeB, routeA]))
        );
      }),
      { seed: 600301, numRuns: 60 }
    );
  });

  it('reordering object keys inside route metadata and nested schemas preserves the semantic hash', async () => {
    const entriesArb = fc.uniqueArray(
      fc.tuple(
        fc.constantFrom('extraA', 'extraB', 'extraC', 'extraD'),
        fc.oneof(fc.integer(), fc.string({ maxLength: 10 }), fc.boolean())
      ),
      { minLength: 2, maxLength: 4, selector: ([key]) => key }
    );

    await fc.assert(
      fc.property(entriesArb, (entries) => {
        const reversed = [...entries].reverse();
        const schemaForward = makeStandardSchema({
          vendor: 'acme',
          version: 1,
          jsonSchema: objectFromEntries(entries),
        });
        const schemaReverse = makeStandardSchema({
          vendor: 'acme',
          version: 1,
          jsonSchema: objectFromEntries(reversed),
        });

        const metadataForward = {
          summary: 'List',
          request: { body: schemaForward },
          tags: ['a', 'b'],
          ...objectFromEntries(entries),
        } as unknown as RouteMetadata;
        const metadataReverse = {
          ...objectFromEntries(reversed),
          tags: ['a', 'b'],
          request: { body: schemaReverse },
          summary: 'List',
        } as unknown as RouteMetadata;

        const routeForward = makeRoute({
          id: 1,
          method: 'GET',
          pattern: '/ordered',
          metadata: metadataForward,
        });
        const routeReverse = makeRoute({
          id: 1,
          method: 'GET',
          pattern: '/ordered',
          metadata: metadataReverse,
        });

        expect(computeSemanticHash(makeIr([routeForward]))).toBe(
          computeSemanticHash(makeIr([routeReverse]))
        );
        expect(computeRouteSemanticHash(routeForward)).toBe(
          computeRouteSemanticHash(routeReverse)
        );
      }),
      { seed: 600301, numRuns: 80 }
    );
  });

  it('bumping compilerVersion changes plan hash while semantic hash stays identical', async () => {
    await fc.assert(
      fc.property(
        fc.string({ maxLength: 12 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (suffix, hasTelemetry, strict, caseSensitive) => {
          const ir = makeIr(
            [
              makeRoute({
                id: 1,
                method: 'GET',
                pattern: `/health-${suffix}`,
                stages: [makeStage({ kind: StageKind.HANDLER, name: 'handler' })],
              }),
            ],
            { hasTelemetry, strict, caseSensitive }
          );
          const semanticBefore = computeSemanticHash(ir);
          const planBefore = computePlanHash(ir);
          const planBumped = computePlanHash(ir, IR_COMPILER_VERSION + 1);

          expect(planBumped).not.toBe(planBefore);
          expect(computeSemanticHash(ir)).toBe(semanticBefore);
          expect(computeModelHash(ir)).toBe(semanticBefore);
        }
      ),
      { seed: 600301, numRuns: 60 }
    );
  });

  it('does not trust forged stage.effects or missing fn when projecting stages and classifying epistemicState', () => {
    const forgedMeta = makeStage({
      kind: StageKind.GUARD,
      name: 'forged-meta-auth',
      effects: StageEffects.ENFORCES_AUTHN,
      fn: withMeta(makeMiddleware('untagged'), { name: 'forged-meta-auth' }),
    });
    const projectedMeta = projectStage(forgedMeta);
    expect(projectedMeta.effects).toBe(0);
    expect(projectedMeta.effectNames).toEqual([]);
    expect(projectedMeta.epistemicState).toBe('declared');
    expect(classifyStageEpistemicState(forgedMeta)).not.toBe('enforced');

    const forgedValidate = makeStage({
      kind: StageKind.VALIDATE,
      name: 'forged-validate-auth',
      effects: StageEffects.ENFORCES_AUTHN,
      fn: makeMiddleware('untagged-validate'),
    });
    const projectedValidate = projectStage(forgedValidate);
    expect(projectedValidate.effects).toBe(0);
    expect(projectedValidate.effectNames).toEqual([]);
    expect(projectedValidate.epistemicState).toBe('declared');
    expect(classifyStageEpistemicState(forgedValidate)).not.toBe('enforced');

    const missingFnValidate = {
      kind: StageKind.VALIDATE,
      name: 'missing-fn-validate',
      effects: StageEffects.VALIDATES_INPUT,
      fn: undefined,
    } as unknown as StageIR;
    const projectedMissing = projectStage(missingFnValidate);
    expect(projectedMissing.effects).toBe(0);
    expect(projectedMissing.effectNames).toEqual([]);
    expect(projectedMissing.epistemicState).toBe('declared');
    expect(classifyStageEpistemicState(missingFnValidate)).not.toBe('enforced');

    const partialFn = makeMiddleware('partial-auth');
    tagStageEffects(partialFn, StageEffects.ENFORCES_AUTHN);
    const partialForge = makeStage({
      kind: StageKind.GUARD,
      name: 'partial-forge',
      fn: withMeta(partialFn, { name: 'partial-forge' }),
      effects: StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
    });
    const projectedPartial = projectStage(partialForge);
    expect(projectedPartial.effects).toBe(StageEffects.ENFORCES_AUTHN);
    expect(projectedPartial.effectNames).toEqual(['ENFORCES_AUTHN']);
    expect(projectedPartial.epistemicState).toBe('declared');
  });

  it('does not trust forged stage.securityCapabilities and marks capability-only stages as non-opaque', () => {
    const forged = projectStage(
      makeStage({
        kind: StageKind.ONION,
        name: 'forged',
        fn: makeMiddleware('forged'),
        securityCapabilities: ['webhook-hmac'],
      }),
    );
    expect(forged.securityCapabilities).toBeUndefined();
    expect(forged.epistemicState).toBe('opaque');

    const capFn = makeMiddleware('cap');
    tagSecurityCapabilities(capFn, ['cors']);
    const verified = projectStage(
      makeStage({
        kind: StageKind.ONION,
        name: 'cap',
        fn: capFn,
        securityCapabilities: ['cors', 'webhook-hmac'],
      }),
    );
    expect(verified.securityCapabilities).toEqual(['cors']);
    expect(verified.epistemicState).not.toBe('opaque');
  });

  it('projects orthogonal securityCapabilities and changes semanticHash vs HARDENS_HTTP alone', () => {
    const corsFn = makeMiddleware('cors');
    tagStageEffects(corsFn, StageEffects.HARDENS_HTTP);
    tagSecurityCapabilities(corsFn, ['cors']);
    const csrfFn = makeMiddleware('csrf');
    tagStageEffects(csrfFn, StageEffects.HARDENS_HTTP);
    tagSecurityCapabilities(csrfFn, ['csrf']);
    const helmetHash = computeSemanticHash(
      makeIr([
        makeRoute({
          id: 1,
          method: 'POST',
          pattern: '/submit',
          stages: [
            makeStage({ kind: StageKind.ONION, name: 'helmet', effects: StageEffects.HARDENS_HTTP }),
            makeStage({ kind: StageKind.HANDLER, name: 'handler' }),
          ],
        }),
      ])
    );
    const corsHash = computeSemanticHash(
      makeIr([
        makeRoute({
          id: 1,
          method: 'POST',
          pattern: '/submit',
          stages: [
            makeStage({
              kind: StageKind.ONION,
              name: 'cors',
              fn: corsFn,
              effects: StageEffects.HARDENS_HTTP,
              securityCapabilities: ['cors'],
            }),
            makeStage({ kind: StageKind.HANDLER, name: 'handler' }),
          ],
        }),
      ])
    );
    const csrfHash = computeSemanticHash(
      makeIr([
        makeRoute({
          id: 1,
          method: 'POST',
          pattern: '/submit',
          stages: [
            makeStage({
              kind: StageKind.ONION,
              name: 'csrf',
              fn: csrfFn,
              effects: StageEffects.HARDENS_HTTP,
              securityCapabilities: ['csrf'],
            }),
            makeStage({ kind: StageKind.HANDLER, name: 'handler' }),
          ],
        }),
      ])
    );
    expect(corsHash).not.toBe(helmetHash);
    expect(csrfHash).not.toBe(helmetHash);
    expect(csrfHash).not.toBe(corsHash);
  });

  it('projects non-memoizing prototype-getter Standard Schemas (Zod v4 shape) and callable function schemas cleanly', () => {
    class ProtoGetterSchema {
      get ['~standard']() {
        return { version: 1 as const, vendor: 'zod', validate: (v: unknown) => ({ value: v }) };
      }
    }
    const callableSchema = Object.assign((v: unknown) => v, {
      '~standard': { version: 1 as const, vendor: 'arktype', validate: (v: unknown) => ({ value: v }) },
    });

    const protoProjected = projectMetadataValue({ body: new ProtoGetterSchema(), query: callableSchema }) as Record<
      string,
      unknown
    >;
    expect(protoProjected.body).toEqual({ $standardSchema: true, vendor: 'zod', version: 1 });
    expect(protoProjected.query).toEqual({ $standardSchema: true, vendor: 'arktype', version: 1 });
    expect(canonicalJson(callableSchema)).toContain('"$standardSchema":true');
    expect(canonicalJson({ body: callableSchema })).toContain('"vendor":"arktype"');
  });

  it('uses canonical descriptor-based authPolicy reading matching verifyIR (no Proxy get/accessor split)', () => {
    let getterCalls = 0;
    const accessorMeta = Object.defineProperty({}, 'authPolicy', {
      enumerable: true,
      get() {
        getterCalls += 1;
        return 'public';
      },
    });
    expect(readRouteAuthPolicy(makeRoute({ pattern: '/a', metadata: accessorMeta }))).toBeUndefined();
    expect(getterCalls).toBe(0);

    const proxyMeta = new Proxy(
      {},
      {
        getOwnPropertyDescriptor: () => ({
          value: 'authorized',
          enumerable: true,
          configurable: true,
          writable: true,
        }),
        get: () => 'public',
      }
    );
    expect(readRouteAuthPolicy(makeRoute({ pattern: '/a', metadata: proxyMeta }))).toBe('authorized');
    expect(
      readRouteAuthPolicy(
        makeRoute({ pattern: '/a', metadata: Object.assign([], { authPolicy: 'public' }) as unknown as RouteMetadata }),
      ),
    ).toBeUndefined();
  });
});
