import { describe, expect, it } from 'vitest';
import { CURRENT_IR_SCHEMA_VERSION, RouteCaps, StageEffects, StageKind } from '@nextrush/stage-meta';
import type { CompiledAppIR, CompiledRouteIR, Middleware, RouteAuthPolicy } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { tagSecurityCapabilities, tagStageEffects } from '@nextrush/stage-meta';
import { NextRushError } from '@nextrush/errors';
import type { GlobalStackModel, MountSegmentPlan } from '../compiler/dispatch-plan';
import { assignMountOwnership } from '../compiler/mount-ownership';
import { isStandardSchemaObject, verifyIR } from '../compiler/verify-ir';

function handler(): Promise<void> {
  return RESOLVED_PROMISE;
}

function route(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  return {
    id: 2,
    method: 'GET',
    pattern: '/users/:id',
    staticSegments: ['users', null],
    params: [{ name: 'id', segmentIndex: 1 }],
    isWildcard: false,
    allowHeader: 'GET, HEAD, OPTIONS',
    caps: RouteCaps.NEEDS_PARAMS,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'getUser', fn: handler }],
    handler,
    autoHead: true,
    ...overrides,
  };
}

function ir(overrides: Partial<CompiledAppIR> = {}): CompiledAppIR {
  return {
    irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    routes: [route()],
    fallbackStages: [],
    hasTelemetry: false,
    isProduction: false,
    strict: false,
    caseSensitive: false,
    ...overrides,
  };
}

function capture(fn: () => void): NextRushError | undefined {
  try {
    fn();
    return undefined;
  } catch (err) {
    expect(err).toBeInstanceOf(NextRushError);
    return err as NextRushError;
  }
}

function expectViolation(fn: () => void, invariant: string): void {
  const err = capture(fn);
  expect(err).toBeDefined();
  expect(err!.code).toBe('NR_IR_INVARIANT_VIOLATION');
  expect(err!.details?.invariant).toBe(invariant);
}

function stackModel(routes: readonly CompiledRouteIR[], prefixes: readonly (readonly string[])[]): GlobalStackModel {
  const specs = prefixes.map((p, i) => ({ index: i, prefixes: p }));
  const assignments = assignMountOwnership(routes, specs);
  const guardSegments: MountSegmentPlan[] = assignments.map((assignment) => ({
    preStages: [],
    assignment,
  }));
  return {
    guardSegments,
    rootPreStages: [],
    postStages: [],
    fallbackStages: [],
    hasGlobalFallback: false,
  };
}

describe('verifyIR keeps the original invariants 01-06 intact', () => {
  it('accepts valid IR with no context', () => {
    expect(() => verifyIR(ir())).not.toThrow();
  });

  it('IR-INV-01 rejects duplicate StageIR references, missing HANDLER, duplicate route ids, ONION after HANDLER', () => {
    const shared = { kind: StageKind.HANDLER, name: 'h', fn: handler } as const;
    expectViolation(() => verifyIR(ir({ routes: [route({ stages: [shared, shared] })] })), 'IR-INV-01');
    expectViolation(
      () => verifyIR(ir({ routes: [route({ stages: [{ kind: StageKind.BEFORE, name: 'b', fn: handler }] })] })),
      'IR-INV-01'
    );
    expectViolation(
      () =>
        verifyIR(
          ir({
            routes: [
              route({
                stages: [
                  { kind: StageKind.HANDLER, name: 'h', fn: handler },
                  { kind: StageKind.ONION, name: 'o', fn: handler },
                ],
              }),
            ],
          })
        ),
      'IR-INV-01'
    );
    expectViolation(
      () =>
        verifyIR(
          ir({
            routes: [route({ id: 4 }), route({ id: 4, pattern: '/other', staticSegments: ['other'], params: [] })],
          })
        ),
      'IR-INV-01'
    );
  });

  it('IR-INV-02 rejects misaligned params', () => {
    expectViolation(
      () => verifyIR(ir({ routes: [route({ params: [{ name: 'id', segmentIndex: 9 }] })] })),
      'IR-INV-02'
    );
  });

  it('IR-INV-03 rejects onion caps and lean tier conflicts', () => {
    expectViolation(
      () => verifyIR(ir({ routes: [route({ caps: RouteCaps.HAS_ONION_WRAPPER })] })),
      'IR-INV-03'
    );
    expectViolation(
      () =>
        verifyIR(
          ir({
            routes: [
              route({
                executionTier: 'route-first-lean',
                stages: [
                  { kind: StageKind.ONION, name: 'o', fn: handler },
                  { kind: StageKind.HANDLER, name: 'h', fn: handler },
                ],
              }),
            ],
          })
        ),
      'IR-INV-03'
    );
  });

  it('IR-INV-04 rejects isAnyMethod without allowHeader', () => {
    expectViolation(
      () => verifyIR(ir({ routes: [route({ isAnyMethod: true, allowHeader: '' })] })),
      'IR-INV-04'
    );
  });

  it('IR-INV-05 rejects syncDispatchSafe with telemetry or fallback', () => {
    expectViolation(
      () => verifyIR(ir({ hasTelemetry: true }), { syncDispatchSafe: true }),
      'IR-INV-05'
    );
    expectViolation(
      () => verifyIR(ir(), { syncDispatchSafe: true, hasGlobalFallback: true }),
      'IR-INV-05'
    );
  });

  it('IR-INV-06 rejects an unexpected schema version', () => {
    expectViolation(
      () => verifyIR({ ...ir(), irSchemaVersion: (CURRENT_IR_SCHEMA_VERSION + 1) as typeof CURRENT_IR_SCHEMA_VERSION }),
      'IR-INV-06'
    );
  });

  it('includes passName in details only when a pass name is supplied', () => {
    const withName = capture(() =>
      verifyIR(
        { ...ir(), irSchemaVersion: (CURRENT_IR_SCHEMA_VERSION + 1) as typeof CURRENT_IR_SCHEMA_VERSION },
        { passName: 'my-pass' }
      )
    );
    expect(withName?.details).toEqual({ invariant: 'IR-INV-06', passName: 'my-pass' });

    const withoutName = capture(() =>
      verifyIR({ ...ir(), irSchemaVersion: (CURRENT_IR_SCHEMA_VERSION + 1) as typeof CURRENT_IR_SCHEMA_VERSION })
    );
    expect(withoutName?.details).toEqual({ invariant: 'IR-INV-06' });
  });
});

describe('IR-INV-07 mount ownership partition', () => {
  it('accepts routes owned by exactly one guard segment', () => {
    const routes = [
      route({ id: 2, pattern: '/api/users', staticSegments: ['api', 'users'], params: [], mountPrefix: '/api' }),
      route({ id: 3, method: 'POST', pattern: '/admin/x', staticSegments: ['admin', 'x'], params: [], mountPrefix: '/admin' }),
    ];
    expect(() => verifyIR(ir({ routes }), { stackModel: stackModel(routes, [['/api'], ['/admin']]) })).not.toThrow();
  });

  it('accepts routes that no guard segment claims', () => {
    const routes = [
      route({ id: 2, pattern: '/api/users', staticSegments: ['api', 'users'], params: [], mountPrefix: '/api' }),
      route({ id: 3, pattern: '/other', staticSegments: ['other'], params: [], mountPrefix: '/other' }),
    ];
    expect(() => verifyIR(ir({ routes }), { stackModel: stackModel(routes, [['/api']]) })).not.toThrow();
  });

  it('fails closed when two guard segments both claim the same route', () => {
    const routes = [
      route({ id: 2, pattern: '/api/users', staticSegments: ['api', 'users'], params: [], mountPrefix: '/api' }),
    ];
    const base = stackModel(routes, [['/api']]);
    const patternClaim: MountSegmentPlan['assignment'] = {
      spec: { index: 0, prefixes: ['/api'] },
      patterns: new Set(['GET /api/users']),
      routeIds: new Set<number>(),
    };
    const idClaim: MountSegmentPlan['assignment'] = {
      spec: { index: 1, prefixes: ['/api'] },
      patterns: undefined,
      routeIds: new Set<number>([2]),
    };
    const model: GlobalStackModel = {
      ...base,
      guardSegments: [
        { preStages: [], assignment: patternClaim },
        { preStages: [], assignment: idClaim },
      ],
    };
    expectViolation(() => verifyIR(ir({ routes }), { stackModel: model }), 'IR-INV-07');
  });

  it('fails closed when a pattern claim and a prefix claim overlap', () => {
    const routes = [
      route({ id: 2, pattern: '/api/users', staticSegments: ['api', 'users'], params: [], mountPrefix: '/api' }),
    ];
    const base = stackModel(routes, [['/api']]);
    const model: GlobalStackModel = {
      ...base,
      guardSegments: [
        { preStages: [], assignment: { spec: { index: 0, prefixes: ['/api'] }, patterns: new Set(['GET /api/users']), routeIds: new Set<number>() } },
        base.guardSegments[0]!,
      ],
    };
    expectViolation(() => verifyIR(ir({ routes }), { stackModel: model }), 'IR-INV-07');
  });
});

describe('IR-INV-08 effect and auth-policy preservation', () => {
  const authFn = tagStageEffects(
    () => RESOLVED_PROMISE,
    StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
  );
  const guardStage = {
    kind: StageKind.GUARD,
    name: 'auth',
    fn: authFn,
    effects: StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
  } as const;

  function twoStage(overrides: Partial<CompiledRouteIR>): CompiledRouteIR {
    return route({
      id: 3,
      pattern: '/secret',
      staticSegments: ['secret'],
      params: [],
      caps: RouteCaps.NONE,
      stages: [guardStage, { kind: StageKind.HANDLER, name: 'h', fn: handler }],
      ...overrides,
    });
  }

  it('accepts identical IR', () => {
    const prev = ir({ routes: [twoStage({ metadata: { authPolicy: 'authorized' } })] });
    expect(() => verifyIR(prev, { prevIr: prev, stage: 'post-transform' })).not.toThrow();
  });

  it('rejects a security effect that the stage function does not carry', () => {
    const untagged = () => RESOLVED_PROMISE;
    const forged = ir({ routes: [twoStage({ stages: [
      { kind: StageKind.GUARD, name: 'auth', fn: untagged, effects: StageEffects.ENFORCES_AUTHN },
      { kind: StageKind.HANDLER, name: 'h', fn: handler },
    ] })] });
    expectViolation(() => verifyIR(forged), 'IR-INV-08');
  });

  it('rejects removal of an untagged GUARD stage during a transform', () => {
    const guard = { kind: StageKind.GUARD, name: 'opaque-auth', fn: handler } as const;
    const prev = ir({ routes: [twoStage({ stages: [guard, { kind: StageKind.HANDLER, name: 'h', fn: handler }] })] });
    const next = ir({ routes: [twoStage({ stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }] })] });
    expectViolation(() => verifyIR(next, { prevIr: prev, stage: 'post-transform' }), 'IR-INV-08');
  });

  it('rejects a pass-introduced GET route with a protected policy but no enforcement', () => {
    const prev = ir({ routes: [route()] });
    const introduced = route({
      id: 8,
      method: 'GET',
      pattern: '/private',
      staticSegments: ['private'],
      params: [],
      metadata: { authPolicy: 'authenticated' },
    });
    expectViolation(() => verifyIR(ir({ routes: [route(), introduced] }), { prevIr: prev }), 'IR-INV-08');
  });

  it('rejects stripped stage effects on a matched route', () => {
    const prev = ir({ routes: [twoStage({})] });
    const next = ir({
      routes: [
        twoStage({
          stages: [{ ...guardStage, effects: StageEffects.ENFORCES_AUTHN }, { kind: StageKind.HANDLER, name: 'h', fn: handler }],
        }),
      ],
    });
    expectViolation(() => verifyIR(next, { prevIr: prev, passName: 'strip' }), 'IR-INV-08');
  });

  it('accepts added stage effects on a matched route', () => {
    const prev = ir({ routes: [twoStage({ stages: [{ ...guardStage, effects: StageEffects.ENFORCES_AUTHN }, { kind: StageKind.HANDLER, name: 'h', fn: handler }] })] });
    const next = ir({ routes: [twoStage({})] });
    expect(() => verifyIR(next, { prevIr: prev })).not.toThrow();
  });

  it('rejects weakening authorized to authenticated', () => {
    const prev = ir({ routes: [twoStage({ metadata: { authPolicy: 'authorized' } })] });
    const next = ir({ routes: [twoStage({ metadata: { authPolicy: 'authenticated' } })] });
    expectViolation(() => verifyIR(next, { prevIr: prev }), 'IR-INV-08');
  });

  it('rejects dropping an explicit public policy', () => {
    const prev = ir({ routes: [twoStage({ metadata: { authPolicy: 'public' } })] });
    const next = ir({ routes: [twoStage({ metadata: {} })] });
    expectViolation(() => verifyIR(next, { prevIr: prev }), 'IR-INV-08');
  });

  it('rejects dropping webhook-hmac', () => {
    const prev = ir({ routes: [twoStage({ metadata: { authPolicy: 'webhook-hmac' } })] });
    const next = ir({ routes: [twoStage({})] });
    expectViolation(() => verifyIR(next, { prevIr: prev }), 'IR-INV-08');
  });

  it('allows strengthening public to any auth policy and authenticated to authorized', () => {
    const policies: readonly (readonly [RouteAuthPolicy, RouteAuthPolicy])[] = [
      ['public', 'authenticated'],
      ['public', 'authorized'],
      ['public', 'webhook-hmac'],
      ['authenticated', 'authorized'],
    ];
    for (const [before, after] of policies) {
      const extraStages =
        after === 'webhook-hmac'
          ? {
              stages: [
                {
                  kind: StageKind.GUARD,
                  name: 'hmac',
                  fn: tagSecurityCapabilities(
                    tagStageEffects(
                      () => RESOLVED_PROMISE,
                      StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
                    ),
                    ['webhook-hmac'],
                  ),
                  effects: StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
                  securityCapabilities: ['authn', 'authz', 'webhook-hmac'] as const,
                },
                { kind: StageKind.HANDLER, name: 'secret', fn: handler },
              ],
            }
          : {};
      const prev = ir({ routes: [twoStage({ ...extraStages, metadata: { authPolicy: before } })] });
      const next = ir({ routes: [twoStage({ ...extraStages, metadata: { authPolicy: after } })] });
      expect(() => verifyIR(next, { prevIr: prev })).not.toThrow();
    }
  });

  it('rejects switching between incompatible auth mechanisms (webhook-hmac vs authenticated/authorized)', () => {
    const incompatible: readonly (readonly [RouteAuthPolicy, RouteAuthPolicy])[] = [
      ['authenticated', 'webhook-hmac'],
      ['webhook-hmac', 'authenticated'],
      ['webhook-hmac', 'authorized'],
      ['authorized', 'webhook-hmac'],
    ];
    for (const [before, after] of incompatible) {
      const prev = ir({ routes: [twoStage({ metadata: { authPolicy: before } })] });
      const next = ir({ routes: [twoStage({ metadata: { authPolicy: after } })] });
      expectViolation(() => verifyIR(next, { prevIr: prev }), 'IR-INV-08');
    }
  });

  it('matches routes by method and pattern when ids are overflow ids', () => {
    const prev = ir({
      routes: [twoStage({ id: 0, metadata: { authPolicy: 'authorized' } })],
    });
    const next = ir({
      routes: [twoStage({ id: 1, metadata: { authPolicy: 'public' } })],
    });
    expectViolation(() => verifyIR(next, { prevIr: prev }), 'IR-INV-08');
  });

  it('ignores routes that exist only in the previous IR', () => {
    const distinctHandler: Middleware = () => RESOLVED_PROMISE;
    const prev = ir({ routes: [twoStage({ id: 3, metadata: { authPolicy: 'authorized' } })] });
    const next = ir({
      routes: [
        route({
          stages: [{ kind: StageKind.HANDLER, name: 'getUser', fn: distinctHandler }],
          handler: distinctHandler,
        }),
      ],
    });
    expect(() => verifyIR(next, { prevIr: prev })).not.toThrow();
  });
});

describe('IR-INV-09 mount prefix alignment', () => {
  it('accepts a pattern that starts with its mount prefix on a segment boundary', () => {
    expect(() =>
      verifyIR(
        ir({
          routes: [
            route({ pattern: '/api/users', mountPrefix: '/api', staticSegments: ['api', 'users'], params: [] }),
          ],
        })
      )
    ).not.toThrow();
  });

  it('accepts a mount prefix equal to the pattern', () => {
    expect(() =>
      verifyIR(ir({ routes: [route({ pattern: '/api', mountPrefix: '/api', staticSegments: ['api'], params: [] })] }))
    ).not.toThrow();
  });

  it('rejects a pattern outside the mount prefix', () => {
    expectViolation(
      () =>
        verifyIR(
          ir({
            routes: [
              route({ pattern: '/v2/users', mountPrefix: '/api', staticSegments: ['v2', 'users'], params: [] }),
            ],
          })
        ),
      'IR-INV-09'
    );
  });

  it('rejects a prefix match that is not on a segment boundary', () => {
    expectViolation(
      () =>
        verifyIR(
          ir({
            routes: [
              route({ pattern: '/apiv2/users', mountPrefix: '/api', staticSegments: ['apiv2', 'users'], params: [] }),
            ],
          })
        ),
      'IR-INV-09'
    );
  });

  it('respects case sensitivity of the IR', () => {
    const caseInsensitive = ir({
      caseSensitive: false,
      routes: [route({ pattern: '/API/users', mountPrefix: '/api', staticSegments: ['API', 'users'], params: [] })],
    });
    expect(() => verifyIR(caseInsensitive)).not.toThrow();

    const caseSensitive = ir({
      caseSensitive: true,
      routes: [route({ pattern: '/API/users', mountPrefix: '/api', staticSegments: ['API', 'users'], params: [] })],
    });
    expectViolation(() => verifyIR(caseSensitive), 'IR-INV-09');
  });

  it('skips the root and undefined mount prefixes', () => {
    expect(() =>
      verifyIR(ir({ routes: [route({ pattern: '/users/:id', mountPrefix: '/' })] }))
    ).not.toThrow();
    expect(() => verifyIR(ir({ routes: [route({ pattern: '/users/:id' })] }))).not.toThrow();
  });

  it('normalizes a trailing slash on the mount prefix', () => {
    expect(() =>
      verifyIR(
        ir({
          routes: [
            route({ pattern: '/api/users', mountPrefix: '/api/', staticSegments: ['api', 'users'], params: [] }),
          ],
        })
      )
    ).not.toThrow();
  });
});

describe('IR-INV-10 trace opt-out', () => {
  it('rejects a trace:false route carrying the telemetry cap at final stage', () => {
    expectViolation(
      () =>
        verifyIR(
          ir({
            hasTelemetry: true,
            routes: [route({ metadata: { trace: false }, caps: RouteCaps.HAS_TELEMETRY })],
          }),
          { stage: 'final' }
        ),
      'IR-INV-10'
    );
  });

  it('rejects at implicit final stage when the IR has telemetry', () => {
    expectViolation(
      () =>
        verifyIR(
          ir({ hasTelemetry: true, routes: [route({ metadata: { trace: false }, caps: RouteCaps.HAS_TELEMETRY })] })
        ),
      'IR-INV-10'
    );
  });

  it('accepts a trace:false route without the telemetry cap', () => {
    expect(() =>
      verifyIR(
        ir({ hasTelemetry: true, routes: [route({ metadata: { trace: false }, caps: RouteCaps.NONE })] }),
        { stage: 'final' }
      )
    ).not.toThrow();
  });

  it('accepts traced routes carrying the telemetry cap', () => {
    expect(() =>
      verifyIR(
        ir({ hasTelemetry: true, routes: [route({ metadata: { trace: 'enabled' }, caps: RouteCaps.HAS_TELEMETRY })] }),
        { stage: 'final' }
      )
    ).not.toThrow();
  });

  it('ignores trace opt-out before the final stage', () => {
    expect(() =>
      verifyIR(
        ir({ hasTelemetry: true, routes: [route({ metadata: { trace: false }, caps: RouteCaps.HAS_TELEMETRY })] }),
        { stage: 'pre-pass' }
      )
    ).not.toThrow();
  });
});

describe('IR-INV-11 IR metadata acyclicity', () => {
  it('accepts deeply nested acyclic metadata', () => {
    const nested = { a: { b: { c: { d: [1, 2, 3] } } } };
    expect(() =>
      verifyIR(ir({ routes: [route({ metadata: nested as never })] }))
    ).not.toThrow();
  });

  it('accepts a non-cyclic shared DAG reference', () => {
    const shared = { kind: 'shared-node' };
    const metadata = { first: shared, second: shared, third: { nested: shared } };
    expect(() => verifyIR(ir({ routes: [route({ metadata: metadata as never })] }))).not.toThrow();
  });

  it('accepts the same shared object across two routes', () => {
    const shared = { reused: true };
    expect(() =>
      verifyIR(
        ir({
          routes: [
            route({ metadata: shared as never }),
            route({ id: 4, pattern: '/b', staticSegments: ['b'], params: [], metadata: shared as never }),
          ],
        })
      )
    ).not.toThrow();
  });

  it('rejects a direct self cycle in route metadata', () => {
    const cyclic: Record<string, unknown> = { name: 'cycle' };
    cyclic.self = cyclic;
    expectViolation(() => verifyIR(ir({ routes: [route({ metadata: cyclic as never })] })), 'IR-INV-11');
  });

  it('rejects an indirect cycle in stage metadata', () => {
    const a: Record<string, unknown> = { name: 'a' };
    const b: Record<string, unknown> = { name: 'b', a };
    a.b = b;
    expectViolation(
      () =>
        verifyIR(
          ir({
            routes: [
              route({
                stages: [
                  { kind: StageKind.HANDLER, name: 'h', fn: handler, metadata: a },
                ],
              }),
            ],
          })
        ),
      'IR-INV-11'
    );
  });

  it('rejects a cycle nested inside an array', () => {
    const node: Record<string, unknown> = { list: [] as unknown[] };
    (node.list as unknown[]).push(node);
    expectViolation(() => verifyIR(ir({ routes: [route({ metadata: node as never })] })), 'IR-INV-11');
  });

  it('skips function values inside metadata', () => {
    const metadata = { cb: () => undefined, nested: { fn: handler } };
    expect(() => verifyIR(ir({ routes: [route({ metadata: metadata as never })] }))).not.toThrow();
  });

  it('accepts an acyclic shared subgraph reused by several stage metadata objects', () => {
    const shared = { schemaId: 'body', props: { a: 1 } };
    const stages = [
      { kind: StageKind.VALIDATE, name: 'v', fn: handler, metadata: { shared } },
      { kind: StageKind.HANDLER, name: 'h', fn: handler, metadata: { nested: { shared } } },
    ] as const;
    expect(() => verifyIR(ir({ routes: [route({ stages: [...stages] })] }))).not.toThrow();
  });

  it('reuses its cycle-detection sets without polluting results across routes', () => {
    const shared = { reused: true };
    const many = Array.from({ length: 64 }, (_, i) =>
      route({ id: 2 + i, pattern: `/r${String(i)}`, staticSegments: [`r${String(i)}`], params: [], metadata: { shared } as never })
    );
    expect(() => verifyIR(ir({ routes: many }))).not.toThrow();
  });

  it('handles metadata primitives, null prototypes and frozen containers', () => {
    const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, { a: { b: 1 } });
    const frozen = Object.freeze({ deep: Object.freeze({ deeper: [1, 2, 3] }) });
    expect(() =>
      verifyIR(
        ir({
          routes: [
            route({ metadata: { n: null, u: undefined, s: 'str', num: 1, b: nullProto } as never }),
            route({ id: 4, pattern: '/f', staticSegments: ['f'], params: [], metadata: frozen as never }),
          ],
        })
      )
    ).not.toThrow();
  });

  it('skips recursive StandardSchemaV1 objects without false-positive IR-INV-11', () => {
    const recursiveSchema: Record<string, unknown> = {
      '~standard': { version: 1, vendor: 'zod', validate: (v: unknown) => ({ value: v }) },
      _def: {},
    };
    (recursiveSchema._def as Record<string, unknown>).parent = recursiveSchema;
    expect(() =>
      verifyIR(
        ir({
          routes: [
            route({
              metadata: { request: { body: recursiveSchema as never } },
            }),
          ],
        })
      )
    ).not.toThrow();
  });

  it('does not let a partial ~standard lookalike bypass metadata cycle checks', () => {
    const lookalike: Record<string, unknown> = {
      '~standard': { validate: (value: unknown) => ({ value }) },
    };
    lookalike.self = lookalike;
    expectViolation(() => verifyIR(ir({ routes: [route({ metadata: lookalike as never })] })), 'IR-INV-11');
  });

  it('does not invoke throwing enumerable getters on metadata objects', () => {
    const metadata: Record<string, unknown> = { summary: 'ok' };
    Object.defineProperty(metadata, 'lazyExplode', {
      enumerable: true,
      get() {
        throw new Error('getter must not be invoked by verifyIR');
      },
    });
    expect(() => verifyIR(ir({ routes: [route({ metadata: metadata as never })] }))).not.toThrow();
  });

  it('scales linearly O(n) at final stage rather than scanning routes quadratically', () => {
    let metadataReads = 0;
    const count = 20;
    const routes = Array.from({ length: count }, (_, i) => {
      const r = route({
        id: 2 + i,
        pattern: `/lin/${String(i)}`,
        staticSegments: ['lin', String(i)],
        params: [],
      });
      const meta = { trace: true as const };
      Object.defineProperty(r, 'metadata', {
        enumerable: true,
        get() {
          metadataReads++;
          return meta;
        },
      });
      return r;
    });
    verifyIR(ir({ hasTelemetry: true, routes }), { stage: 'final' });
    expect(metadataReads).toBeLessThanOrEqual(count * 3);
  });

  it('rejects post-handler csrf/cors/webhook-hmac capabilities while allowing post-handler HARDENS_HTTP', () => {
    const csrfFn = tagSecurityCapabilities(() => RESOLVED_PROMISE, ['csrf']);
    expectViolation(
      () =>
        verifyIR(
          ir({
            routes: [
              route({
                stages: [
                  { kind: StageKind.HANDLER, name: 'h', fn: handler },
                  {
                    kind: StageKind.AFTER,
                    name: 'csrf',
                    fn: csrfFn,
                    securityCapabilities: ['csrf'],
                  },
                ],
              }),
            ],
          })
        ),
      'IR-INV-08'
    );

    const authedHandler = tagStageEffects(() => RESOLVED_PROMISE, StageEffects.ENFORCES_AUTHN);
    expect(() =>
      verifyIR(
        ir({
          routes: [
            route({
              handler: authedHandler,
              stages: [
                { kind: StageKind.HANDLER, name: 'h', fn: authedHandler, effects: StageEffects.ENFORCES_AUTHN },
                { kind: StageKind.AFTER, name: 'helmet', fn: handler, effects: StageEffects.HARDENS_HTTP },
              ],
            }),
          ],
        })
      )
    ).not.toThrow();
  });

  it('rejects wraparound RouteCaps, wraparound StageEffects, invalid stage kind, and bogus executionTier', () => {
    expectViolation(() => verifyIR(ir({ routes: [route({ caps: 2 ** 32 })] })), 'IR-INV-03');
    expectViolation(
      () =>
        verifyIR(
          ir({
            routes: [
              route({ executionTier: 'bogus-tier' as CompiledRouteIR['executionTier'] }),
            ],
          })
        ),
      'IR-INV-03'
    );
    expectViolation(
      () =>
        verifyIR(
          ir({
            routes: [
              route({
                stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler, effects: 2 ** 32 }],
              }),
            ],
          })
        ),
      'IR-INV-08'
    );
    expectViolation(
      () =>
        verifyIR(
          ir({
            routes: [
              route({
                stages: [{ kind: 2.5 as typeof StageKind.HANDLER, name: 'bad', fn: handler }],
              }),
            ],
          })
        ),
      'IR-INV-01'
    );
  });

  it('validates fallbackStages grammar forbidding HANDLER, FILTER, and invalid effects', () => {
    expectViolation(
      () => verifyIR(ir({ fallbackStages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }] })),
      'IR-INV-01'
    );
    expectViolation(
      () => verifyIR(ir({ fallbackStages: [{ kind: StageKind.FILTER, name: 'f', fn: handler }] })),
      'IR-INV-01'
    );
    expectViolation(
      () => verifyIR(ir({ fallbackStages: [{ kind: StageKind.AFTER, name: 'a', fn: handler, effects: 2 ** 32 }] })),
      'IR-INV-08'
    );
    expect(() =>
      verifyIR(
        ir({
          fallbackStages: [{ kind: StageKind.ONION, name: 'fb', fn: handler, effects: StageEffects.HARDENS_HTTP }],
        })
      )
    ).not.toThrow();
  });

  it('recognizes prototype-defined Standard Schema methods and fails closed on hostile Proxy traps', () => {
    class StandardImpl {
      readonly version = 1;
      readonly vendor = 'proto-schema';
      validate(value: unknown) {
        return { value };
      }
    }
    const classSchema = { '~standard': new StandardImpl() };
    expect(isStandardSchemaObject(classSchema)).toBe(true);

    const hostileProxy = {
      '~standard': new Proxy(
        {},
        {
          getOwnPropertyDescriptor() {
            throw new Error('trap boom');
          },
        }
      ),
    };
    expect(isStandardSchemaObject(hostileProxy)).toBe(false);
  });

  it('reads ~standard once without TOCTOU double-read and accepts callable function schemas', () => {
    let reads = 0;
    const validStandard = { version: 1, vendor: 'single-read', validate: (v: unknown) => ({ value: v }) };
    const flipping = Object.defineProperty({}, '~standard', {
      get() {
        reads++;
        return reads === 1 ? validStandard : undefined;
      },
      enumerable: true,
    });
    expect(isStandardSchemaObject(flipping)).toBe(false);
    expect(reads).toBe(0);

    const callableSchema = Object.assign((v: unknown) => v, {
      '~standard': { version: 1, vendor: 'arktype', validate: (v: unknown) => ({ value: v }) },
    });
    expect(isStandardSchemaObject(callableSchema)).toBe(true);
  });

  it('rejects removal of an untagged GUARD stage from fallbackStages during a transform', () => {
    const guard = { kind: StageKind.GUARD, name: 'fb-guard', fn: handler } as const;
    const prev = ir({ fallbackStages: [guard] });
    const next = ir({ fallbackStages: [] });
    expectViolation(() => verifyIR(next, { prevIr: prev, stage: 'post-transform' }), 'IR-INV-08');
  });

  it('handles malformed stages with missing stage.fn without throwing TypeError', () => {
    const broken = { kind: StageKind.ONION, name: 'broken', fn: undefined as unknown as typeof handler };
    expect(() => verifyIR(ir({ fallbackStages: [broken] }))).not.toThrow(TypeError);
  });

  it('rejects transform passes that inject authPolicy public on newly added mutating routes', () => {
    const prev = ir({ routes: [route({ id: 2, method: 'GET', pattern: '/existing' })] });
    const next = ir({
      routes: [
        route({ id: 2, method: 'GET', pattern: '/existing' }),
        route({
          id: 3,
          method: 'POST',
          pattern: '/injected-public',
          metadata: { authPolicy: 'public' },
        }),
      ],
    });
    expectViolation(() => verifyIR(next, { prevIr: prev, stage: 'post-transform' }), 'IR-INV-08');
  });

  it('rejects cors or csrf capabilities for authPolicy webhook-hmac and accepts webhook-hmac exclusively', () => {
    const prev = ir({ routes: [route({ id: 2, method: 'GET', pattern: '/existing' })] });
    for (const wrongCap of ['cors', 'csrf'] as const) {
      const wrongFn = tagSecurityCapabilities(
        tagStageEffects(() => RESOLVED_PROMISE, StageEffects.HARDENS_HTTP),
        [wrongCap],
      );
      const nextWrong = ir({
        routes: [
          route({ id: 2, method: 'GET', pattern: '/existing' }),
          route({
            id: 3,
            method: 'POST',
            pattern: '/webhook',
            executionTier: 'tier1-onion',
            metadata: { authPolicy: 'webhook-hmac' },
            stages: [
              {
                kind: StageKind.ONION,
                name: wrongCap,
                fn: wrongFn,
                effects: StageEffects.HARDENS_HTTP,
                securityCapabilities: [wrongCap],
              },
              { kind: StageKind.HANDLER, name: 'h', fn: handler },
            ],
          }),
        ],
      });
      expectViolation(() => verifyIR(nextWrong, { prevIr: prev, stage: 'post-transform' }), 'IR-INV-08');
    }

    const hmacFn = tagSecurityCapabilities(() => RESOLVED_PROMISE, ['webhook-hmac']);
    const nextOk = ir({
      routes: [
        route({ id: 2, method: 'GET', pattern: '/existing' }),
        route({
          id: 3,
          method: 'POST',
          pattern: '/webhook',
          metadata: { authPolicy: 'webhook-hmac' },
          stages: [
            {
              kind: StageKind.GUARD,
              name: 'hmac',
              fn: hmacFn,
              securityCapabilities: ['webhook-hmac'],
            },
            { kind: StageKind.HANDLER, name: 'h', fn: handler },
          ],
        }),
      ],
    });
    expect(() => verifyIR(nextOk, { prevIr: prev, stage: 'post-transform' })).not.toThrow();
  });

  it('rejects authz before authn via capabilities, new mutating route with authz/webhook-hmac only and no authPolicy, and fallback capability loss', () => {
    const authnFn = tagSecurityCapabilities(() => RESOLVED_PROMISE, ['authn']);
    const authzFn = tagSecurityCapabilities(() => RESOLVED_PROMISE, ['authz']);
    const hmacFn = tagSecurityCapabilities(() => RESOLVED_PROMISE, ['webhook-hmac']);
    const limitFn = tagSecurityCapabilities(() => RESOLVED_PROMISE, ['body-limit']);

    const prevOrdered = ir({
      routes: [
        route({
          id: 2,
          method: 'POST',
          pattern: '/ordered',
          stages: [
            { kind: StageKind.GUARD, name: 'authn', fn: authnFn, securityCapabilities: ['authn'] },
            { kind: StageKind.GUARD, name: 'authz', fn: authzFn, securityCapabilities: ['authz'] },
            { kind: StageKind.HANDLER, name: 'h', fn: handler },
          ],
        }),
      ],
    });
    const nextSwapped = ir({
      routes: [
        route({
          id: 2,
          method: 'POST',
          pattern: '/ordered',
          stages: [
            { kind: StageKind.GUARD, name: 'authz', fn: authzFn, securityCapabilities: ['authz'] },
            { kind: StageKind.GUARD, name: 'authn', fn: authnFn, securityCapabilities: ['authn'] },
            { kind: StageKind.HANDLER, name: 'h', fn: handler },
          ],
        }),
      ],
    });
    expectViolation(() => verifyIR(nextSwapped, { prevIr: prevOrdered, stage: 'post-transform' }), 'IR-INV-08');

    const prevEmpty = ir({ routes: [route({ id: 2, method: 'GET', pattern: '/existing' })] });
    for (const [name, fn, cap] of [
      ['authz', authzFn, 'authz'],
      ['hmac', hmacFn, 'webhook-hmac'],
    ] as const) {
      const injected = ir({
        routes: [
          route({ id: 2, method: 'GET', pattern: '/existing' }),
          route({
            id: 3,
            method: 'POST',
            pattern: '/backdoor',
            stages: [
              { kind: StageKind.GUARD, name, fn, securityCapabilities: [cap] },
              { kind: StageKind.HANDLER, name: 'h', fn: handler },
            ],
          }),
        ],
      });
      expectViolation(() => verifyIR(injected, { prevIr: prevEmpty, stage: 'post-transform' }), 'IR-INV-08');
    }

    const prevFallback = ir({
      fallbackStages: [
        { kind: StageKind.BEFORE, name: 'bodyLimit', fn: limitFn, securityCapabilities: ['body-limit'] },
      ],
    });
    const nextFallback = ir({ fallbackStages: [] });
    expectViolation(() => verifyIR(nextFallback, { prevIr: prevFallback, stage: 'post-transform' }), 'IR-INV-08');
  });
});
