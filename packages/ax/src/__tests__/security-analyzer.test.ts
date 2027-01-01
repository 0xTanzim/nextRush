import {
  CURRENT_IR_SCHEMA_VERSION,
  StageEffects,
  StageKind,
  tagSecurityCapabilities,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type {
  CompiledApp,
  CompiledRouteIR,
  DoctorCheck,
  HttpMethod,
  IrDiagnostic,
  SecurityCapability,
  StageIR,
  StageKindValue,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { analyzeSecurityPolicy } from '../security-analyzer';

const okHandler: CompiledRouteIR['handler'] = (ctx) => ctx.json({ ok: true });

const handlerStage: StageIR = {
  kind: StageKind.HANDLER,
  name: 'handler',
  fn: okHandler,
};

function stage(
  name: string,
  kind: StageKindValue,
  effects: number,
  caps?: readonly SecurityCapability[],
): StageIR {
  const fn: StageIR['fn'] = async (_ctx, next) => {
    await next();
  };
  if (effects !== 0) tagStageEffects(fn, effects);
  if (caps !== undefined && caps.length > 0) tagSecurityCapabilities(fn, caps);
  return {
    kind,
    name,
    fn,
    effects,
    ...(caps !== undefined && caps.length > 0 ? { securityCapabilities: caps } : {}),
  };
}

interface RouteSpec {
  readonly id?: number;
  readonly method?: HttpMethod;
  readonly pattern?: string;
  readonly stages?: readonly StageIR[];
  readonly metadata?: CompiledRouteIR['metadata'];
  readonly autoHead?: boolean;
}

function route(spec: RouteSpec = {}): CompiledRouteIR {
  const method = spec.method ?? 'POST';
  const pattern = spec.pattern ?? '/items';
  return {
    id: spec.id ?? 2,
    method,
    pattern,
    staticSegments: pattern === '/' ? [] : pattern.slice(1).split('/'),
    params: [],
    isWildcard: false,
    allowHeader: method,
    caps: 0,
    executionTier: 'route-first-lean',
    stages: spec.stages ?? [handlerStage],
    handler: okHandler,
    autoHead: spec.autoHead === true,
    ...(spec.metadata !== undefined ? { metadata: spec.metadata } : {}),
  };
}

interface CompiledSpec {
  readonly routes?: readonly CompiledRouteIR[];
  readonly isProduction?: boolean;
  readonly strict?: boolean;
  readonly caseSensitive?: boolean;
  readonly diagnostics?: readonly IrDiagnostic[];
}

function compiledApp(spec: CompiledSpec = {}): CompiledApp {
  return {
    ir: {
      irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      routes: spec.routes ?? [],
      fallbackStages: [],
      hasTelemetry: false,
      isProduction: spec.isProduction === true,
      strict: spec.strict ?? false,
      caseSensitive: spec.caseSensitive ?? true,
    },
    matcher: null,
    syncDispatchSafe: false,
    hasGlobalFallback: false,
    hasTelemetry: false,
    ...(spec.diagnostics !== undefined ? { diagnostics: spec.diagnostics } : {}),
    execute: async () => {},
    executeRoute: async () => {},
    executeFallback: async () => {},
    handleError: async () => {},
  };
}

function findByCode(checks: readonly DoctorCheck[], code: string): DoctorCheck | undefined {
  return checks.find((check) => check.code === code);
}

describe('webhook HMAC routes read the raw body before signature verification', () => {
  const webhookStages: readonly StageIR[] = [
    stage('rawBody', StageKind.ONION, StageEffects.READS_BODY),
    stage('verifyHmac', StageKind.GUARD, StageEffects.ENFORCES_AUTHN, ['webhook-hmac']),
    handlerStage,
  ];

  it('suppresses body-before-auth and unauthenticated-mutation for authPolicy webhook-hmac', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/webhooks/stripe',
            stages: webhookStages,
            metadata: { authPolicy: 'webhook-hmac' },
          }),
        ],
      }),
    );

    expect(findByCode(checks, 'NR_SEC_BODY_BEFORE_AUTH')).toBeUndefined();
    expect(findByCode(checks, 'NR_SEC_UNAUTHENTICATED_MUTATION')).toBeUndefined();
  });

  it('emits body-before-auth when the same route is labeled authenticated', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/webhooks/stripe',
            stages: webhookStages,
            metadata: { authPolicy: 'authenticated' },
          }),
        ],
      }),
    );

    const check = findByCode(checks, 'NR_SEC_BODY_BEFORE_AUTH');
    expect(check).toMatchObject({ code: 'NR_SEC_BODY_BEFORE_AUTH', severity: 'warning' });
    expect(check?.confidence).toBe('high');
    expect(check?.target).toBe('POST /webhooks/stripe');
    expect(check?.fix).toContain('StageEffects.ENFORCES_AUTHN');
    expect(check?.fix).toContain("authPolicy: 'webhook-hmac'");
  });

  it('flags an unprotected mutation under the public-webhook profile with webhook guidance', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/hooks',
            stages: [handlerStage],
          }),
        ],
      }),
      { profile: 'public-webhook' },
    );

    const check = findByCode(checks, 'NR_SEC_UNAUTHENTICATED_MUTATION');
    expect(check).toMatchObject({ code: 'NR_SEC_UNAUTHENTICATED_MUTATION', severity: 'warning' });
    expect(check?.confidence).toBe('medium');
    expect(check?.fix).toContain("authPolicy: 'webhook-hmac'");
    expect(check?.fix).toContain('StageEffects.ENFORCES_AUTHN');
  });
});

describe('PARSES_IDENTITY is not authentication enforcement', () => {
  it('does not credit security effects placed after the handler', () => {
    const checks = analyzeSecurityPolicy(compiledApp({
      routes: [route({
        stages: [stage('body', StageKind.BODY, StageEffects.READS_BODY), handlerStage,
          stage('authenticate', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
          stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT)],
      })],
    }));

    expect(findByCode(checks, 'NR_SEC_UNAUTHENTICATED_MUTATION')?.code).toBe('NR_SEC_UNAUTHENTICATED_MUTATION');
    expect(findByCode(checks, 'NR_SEC_UNVALIDATED_BODY')?.code).toBe('NR_SEC_UNVALIDATED_BODY');
  });

  it('still flags unauthenticated mutation when only PARSES_IDENTITY is present', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/orders',
            stages: [
              stage('parseIdentity', StageKind.ONION, StageEffects.PARSES_IDENTITY),
              handlerStage,
            ],
          }),
        ],
      }),
    );

    const check = findByCode(checks, 'NR_SEC_UNAUTHENTICATED_MUTATION');
    expect(check).toMatchObject({ code: 'NR_SEC_UNAUTHENTICATED_MUTATION', confidence: 'medium' });
    expect(check?.message).toContain('PARSES_IDENTITY');
    expect(check?.message).toContain('ENFORCES_AUTHN');
    expect(check?.message).toMatch(/only parses identity/);
    expect(check?.message).toMatch(/does not enforce/);
  });

  it('clears unauthenticated mutation once ENFORCES_AUTHN is enforced', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/orders',
            stages: [
              stage('parseIdentity', StageKind.ONION, StageEffects.PARSES_IDENTITY),
              stage('requireAuth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
              handlerStage,
            ],
          }),
        ],
      }),
    );

    expect(findByCode(checks, 'NR_SEC_UNAUTHENTICATED_MUTATION')).toBeUndefined();
  });
});

describe('NR_SEC_UNAUTHORIZED_MUTATION reports missing ENFORCES_AUTHZ', () => {
  it('flags explicit authPolicy authorized at high confidence and clears with ENFORCES_AUTHZ', () => {
    const missing = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/billing',
            metadata: { authPolicy: 'authorized' },
            stages: [
              stage('requireAuth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
              handlerStage,
            ],
          }),
        ],
      }),
    );

    const check = findByCode(missing, 'NR_SEC_UNAUTHORIZED_MUTATION');
    expect(check).toMatchObject({ code: 'NR_SEC_UNAUTHORIZED_MUTATION', confidence: 'high' });
    expect(check?.severity).toBe('warning');
    expect(check?.fix).toContain('StageEffects.ENFORCES_AUTHZ');

    const compliant = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/billing',
            metadata: { authPolicy: 'authorized' },
            stages: [
              stage('requireAuth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
              stage('requireRole', StageKind.GUARD, StageEffects.ENFORCES_AUTHZ),
              handlerStage,
            ],
          }),
        ],
      }),
    );
    expect(findByCode(compliant, 'NR_SEC_UNAUTHORIZED_MUTATION')).toBeUndefined();
  });

  it('flags authenticated mutations under strict-api at medium confidence', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'PATCH',
            pattern: '/orders/:id',
            metadata: { authPolicy: 'authenticated' },
            stages: [
              stage('requireAuth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
              handlerStage,
            ],
          }),
        ],
      }),
    );

    const check = findByCode(checks, 'NR_SEC_UNAUTHORIZED_MUTATION');
    expect(check).toMatchObject({ code: 'NR_SEC_UNAUTHORIZED_MUTATION', confidence: 'medium' });
    expect(check?.message).toContain('strict-api');
  });

  it('does not infer missing authorization under the public-webhook profile', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/hooks',
            metadata: { authPolicy: 'authenticated' },
            stages: [
              stage('requireAuth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
              handlerStage,
            ],
          }),
        ],
      }),
      { profile: 'public-webhook' },
    );

    expect(findByCode(checks, 'NR_SEC_UNAUTHORIZED_MUTATION')).toBeUndefined();
  });
});

describe('NR_SEC_UNVALIDATED_BODY requires VALIDATES_INPUT or an inline schema', () => {
  it('warns when a route reads a body without validation and clears with VALIDATES_INPUT', () => {
    const readOnly = [
      stage('body', StageKind.BODY, StageEffects.READS_BODY),
      handlerStage,
    ];
    const missing = analyzeSecurityPolicy(
      compiledApp({
        routes: [route({ method: 'POST', pattern: '/notes', stages: readOnly })],
      }),
    );

    const check = findByCode(missing, 'NR_SEC_UNVALIDATED_BODY');
    expect(check).toMatchObject({ code: 'NR_SEC_UNVALIDATED_BODY', confidence: 'medium' });
    expect(check?.fix).toContain('StageEffects.VALIDATES_INPUT');
    expect(check?.fix).toContain('validate({ body: schema })');

    const compliant = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/notes',
            stages: [
              stage('body', StageKind.BODY, StageEffects.READS_BODY),
              stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT),
              handlerStage,
            ],
          }),
        ],
      }),
    );
    expect(findByCode(compliant, 'NR_SEC_UNVALIDATED_BODY')).toBeUndefined();
  });

  it('treats an inline request.body schema as validation', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/notes',
            stages: [stage('body', StageKind.BODY, StageEffects.READS_BODY), handlerStage],
            metadata: {
              request: {
                body: {
                  '~standard': {
                    version: 1 as const,
                    vendor: 'test',
                    validate: (value: unknown) => ({ value }),
                  },
                },
              },
            },
          }),
        ],
      }),
    );

    expect(findByCode(checks, 'NR_SEC_UNVALIDATED_BODY')).toBeUndefined();
  });
});

describe('NR_SEC_OPAQUE_GUARD flags untagged guards and custom middleware', () => {
  it('always flags an untagged GUARD stage even when another stage enforces authn', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'GET',
            pattern: '/admin',
            stages: [
              stage('requireAuth', StageKind.ONION, StageEffects.ENFORCES_AUTHN),
              stage('mysteryGuard', StageKind.GUARD, 0),
              handlerStage,
            ],
          }),
        ],
      }),
    );

    const check = findByCode(checks, 'NR_SEC_OPAQUE_GUARD');
    expect(check).toMatchObject({ code: 'NR_SEC_OPAQUE_GUARD', confidence: 'low' });
    expect(check?.state).toBe('unknown');
    expect(check?.message).toContain('mysteryGuard');
    expect(check?.fix).toContain('tagStageEffects(fn, StageEffects.ENFORCES_AUTHN)');
  });

  it('flags untagged custom middleware on a protected route and deduplicates per route', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'GET',
            pattern: '/account',
            metadata: { authPolicy: 'authenticated' },
            stages: [
              stage('customA', StageKind.ONION, 0),
              stage('customB', StageKind.BEFORE, 0),
              handlerStage,
            ],
          }),
        ],
      }),
    );

    const opaque = checks.filter((check) => check.code === 'NR_SEC_OPAQUE_GUARD');
    expect(opaque).toHaveLength(1);
    expect(opaque[0]?.confidence).toBe('low');
    expect(opaque[0]?.state).toBe('unknown');
    expect(opaque[0]?.message).toContain('customA');
    expect(opaque[0]?.message).toContain('customB');
    expect(opaque[0]?.fix).toContain('tagStageEffects');
    expect(opaque[0]?.fix).toContain('StageEffects.ENFORCES_AUTHN');
  });

  it('does not flag untagged custom middleware on an explicitly public GET route', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'GET',
            pattern: '/health',
            metadata: { authPolicy: 'public' },
            stages: [stage('addsHeader', StageKind.ONION, 0), handlerStage],
          }),
        ],
      }),
    );

    expect(findByCode(checks, 'NR_SEC_OPAQUE_GUARD')).toBeUndefined();
  });
});

describe('structural checks and strict severity promotion', () => {
  it('emits NR_SEC_MISSING_ERROR_HANDLER for production without an error handler', () => {
    const checks = analyzeSecurityPolicy(compiledApp({ isProduction: true }), {
      hasErrorHandler: false,
    });

    expect(findByCode(checks, 'NR_SEC_MISSING_ERROR_HANDLER')).toEqual({
      id: 'sec-missing-error-handler',
      code: 'NR_SEC_MISSING_ERROR_HANDLER',
      severity: 'error',
      confidence: 'high',
      target: 'Application.middleware',
      message: 'Production application has no registered error handler.',
      fix: 'Register app.setErrorHandler(fn) or app.use(errorHandler()) before routes.',
      retryable: false,
      state: 'inferred',
    });
  });

  it('does not emit NR_SEC_MISSING_ERROR_HANDLER when present, unconfirmed, or non-production', () => {
    expect(
      findByCode(
        analyzeSecurityPolicy(compiledApp({ isProduction: true }), { hasErrorHandler: true }),
        'NR_SEC_MISSING_ERROR_HANDLER',
      ),
    ).toBeUndefined();
    expect(
      findByCode(
        analyzeSecurityPolicy(compiledApp({ isProduction: true })),
        'NR_SEC_MISSING_ERROR_HANDLER',
      ),
    ).toBeUndefined();
    expect(
      findByCode(
        analyzeSecurityPolicy(compiledApp({ isProduction: false }), { hasErrorHandler: false }),
        'NR_SEC_MISSING_ERROR_HANDLER',
      ),
    ).toBeUndefined();
  });

  it('maps compiled IR diagnostics into DoctorChecks with a default fix', () => {
    const diagnostics: readonly IrDiagnostic[] = [
      {
        code: 'NR_IR_SAMPLE',
        severity: 'warning',
        message: 'Sample diagnostic',
        stage: 'handler',
      },
      {
        code: 'NR_IR_ROUTE',
        severity: 'error',
        message: 'Route diagnostic',
        route: 'POST /orders',
      },
    ];

    expect(analyzeSecurityPolicy(compiledApp({ diagnostics }))).toEqual([
      {
        id: 'ir-diag-NR_IR_SAMPLE-handler',
        code: 'NR_IR_SAMPLE',
        severity: 'warning',
        confidence: 'high',
        target: 'handler',
        message: 'Sample diagnostic',
        fix: 'Resolve the compiler diagnostic reported on the compiled IR.',
        retryable: false,
        state: 'inferred',
      },
      {
        id: 'ir-diag-NR_IR_ROUTE-POST /orders',
        code: 'NR_IR_ROUTE',
        severity: 'error',
        confidence: 'high',
        target: 'POST /orders',
        message: 'Route diagnostic',
        fix: 'Resolve the compiler diagnostic reported on the compiled IR.',
        retryable: false,
        state: 'inferred',
      },
    ]);
  });

  it('does not duplicate diagnostics already present in existingChecks', () => {
    const existing: DoctorCheck = {
      id: 'shadowed-GET-/late',
      code: 'NR_RTR_SHADOWED_ROUTE',
      severity: 'warning',
      target: 'GET /late',
      message: 'already known',
      fix: 'reorder',
      retryable: false,
      state: 'inferred',
    };
    const checks = analyzeSecurityPolicy(
      compiledApp({
        diagnostics: [
          {
            code: 'NR_RTR_SHADOWED_ROUTE',
            severity: 'warning',
            message: 'duplicate',
            route: 'GET /late',
          },
        ],
      }),
      { existingChecks: [existing] },
    );

    expect(checks).toEqual([]);
  });

  it('promotes policy warnings to errors when strict is true', () => {
    const routes: readonly CompiledRouteIR[] = [
      route({
        id: 2,
        method: 'POST',
        pattern: '/orders',
        stages: [
          stage('body', StageKind.BODY, StageEffects.READS_BODY),
          stage('requireAuth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
          handlerStage,
        ],
      }),
      route({
        id: 3,
        method: 'POST',
        pattern: '/open',
        stages: [handlerStage],
      }),
      route({
        id: 4,
        method: 'GET',
        pattern: '/admin',
        stages: [stage('mysteryGuard', StageKind.GUARD, 0), handlerStage],
      }),
    ];
    const normal = analyzeSecurityPolicy(compiledApp({ routes }));
    const strict = analyzeSecurityPolicy(compiledApp({ routes }), { strict: true });

    for (const code of [
      'NR_SEC_BODY_BEFORE_AUTH',
      'NR_SEC_UNVALIDATED_BODY',
      'NR_SEC_UNAUTHORIZED_MUTATION',
      'NR_SEC_UNAUTHENTICATED_MUTATION',
      'NR_SEC_OPAQUE_GUARD',
    ]) {
      expect(findByCode(normal, code)?.severity).toBe('warning');
      expect(findByCode(strict, code)?.severity).toBe('error');
    }
  });
});

describe('compliant security pipelines are silent', () => {
  it('does not treat rate limiting as authentication before body reads', () => {
    const checks = analyzeSecurityPolicy(compiledApp({
      routes: [route({
        method: 'POST',
        pattern: '/limited',
        stages: [stage('rateLimit', StageKind.ONION, StageEffects.RATE_LIMITS),
          stage('body', StageKind.BODY, StageEffects.READS_BODY), handlerStage],
      })],
    }));
    expect(findByCode(checks, 'NR_SEC_BODY_BEFORE_AUTH')?.code).toBe('NR_SEC_BODY_BEFORE_AUTH');
  });

  it('produces zero checks when rate limit, authn, authz, body read, and validation are ordered correctly', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/items',
            metadata: { authPolicy: 'authorized' },
            stages: [
              stage('rateLimit', StageKind.ONION, StageEffects.RATE_LIMITS),
              stage('authenticate', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
              stage('authorize', StageKind.GUARD, StageEffects.ENFORCES_AUTHZ),
              stage('body', StageKind.BODY, StageEffects.READS_BODY),
              stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT),
              handlerStage,
            ],
          }),
        ],
      }),
    );

    expect(checks).toEqual([]);
  });

  it('skips auto-generated HEAD mirror routes only when paired with a GET route having matching security effects', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            id: 1,
            method: 'GET',
            pattern: '/items',
            stages: [stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN), handlerStage],
          }),
          route({
            id: 2,
            method: 'HEAD',
            pattern: '/items',
            autoHead: true,
            stages: [stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN), handlerStage],
          }),
        ],
      }),
    );

    expect(checks).toEqual([]);
  });

  it('flags autoHead HEAD routes whose security effects are weaker than their paired GET route', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            id: 1,
            method: 'GET',
            pattern: '/admin',
            stages: [
              stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
              stage('authz', StageKind.GUARD, StageEffects.ENFORCES_AUTHZ),
              handlerStage,
            ],
          }),
          route({
            id: 2,
            method: 'HEAD',
            pattern: '/admin',
            autoHead: true,
            stages: [handlerStage],
          }),
        ],
      }),
    );

    const check = findByCode(checks, 'NR_SEC_HEAD_PARITY_MISMATCH');
    expect(check).toMatchObject({ code: 'NR_SEC_HEAD_PARITY_MISMATCH', target: 'HEAD /admin' });
    expect(check?.severity).toBe('warning');
    expect(check?.message).toContain('ENFORCES_AUTHN');
    expect(check?.message).toContain('ENFORCES_AUTHZ');
  });

  it('flags explicit HEAD routes that weaken security effects relative to their paired GET route', () => {
    const routes: readonly CompiledRouteIR[] = [
      route({
        id: 1,
        method: 'GET',
        pattern: '/secret',
        stages: [
          stage('limit', StageKind.ONION, StageEffects.RATE_LIMITS),
          stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
          handlerStage,
        ],
      }),
      route({
        id: 2,
        method: 'HEAD',
        pattern: '/secret',
        autoHead: false,
        stages: [handlerStage],
      }),
    ];

    const checks = analyzeSecurityPolicy(compiledApp({ routes }));
    const check = findByCode(checks, 'NR_SEC_HEAD_PARITY_MISMATCH');
    expect(check).toMatchObject({ code: 'NR_SEC_HEAD_PARITY_MISMATCH', target: 'HEAD /secret' });
    expect(check?.severity).toBe('warning');
    expect(check?.message).toContain('ENFORCES_AUTHN');
    expect(check?.message).toContain('RATE_LIMITS');

    const strictChecks = analyzeSecurityPolicy(compiledApp({ routes }), { strict: true });
    expect(findByCode(strictChecks, 'NR_SEC_HEAD_PARITY_MISMATCH')?.severity).toBe('error');
  });

  it('allows explicit HEAD routes that preserve all security effects of their paired GET route', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            id: 1,
            method: 'GET',
            pattern: '/secret',
            stages: [
              stage('limit', StageKind.ONION, StageEffects.RATE_LIMITS),
              stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
              handlerStage,
            ],
          }),
          route({
            id: 2,
            method: 'HEAD',
            pattern: '/secret',
            autoHead: false,
            stages: [
              stage('limit', StageKind.ONION, StageEffects.RATE_LIMITS),
              stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
              handlerStage,
            ],
          }),
        ],
      }),
    );

    expect(findByCode(checks, 'NR_SEC_HEAD_PARITY_MISMATCH')).toBeUndefined();
  });

  it('does not blindly skip unpaired or non-HEAD routes marked autoHead: true', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            id: 1,
            method: 'POST',
            pattern: '/forged',
            autoHead: true,
            stages: [handlerStage],
          }),
        ],
      }),
    );

    expect(findByCode(checks, 'NR_SEC_UNAUTHENTICATED_MUTATION')?.code).toBe('NR_SEC_UNAUTHENTICATED_MUTATION');
  });

  it('recognizes fused ENFORCES_AUTHN on StageKind.HANDLER while still flagging post-handler ENFORCES_AUTHN', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/items',
            stages: [stage('handler', StageKind.HANDLER, StageEffects.ENFORCES_AUTHN)],
          }),
          route({
            id: 3,
            method: 'POST',
            pattern: '/unsafe',
            stages: [
              handlerStage,
              stage('lateAuth', StageKind.AFTER, StageEffects.ENFORCES_AUTHN),
            ],
          }),
        ],
      }),
    );

    expect(
      checks.filter((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION').map((c) => c.target)
    ).toEqual(['POST /unsafe']);
  });

  it('flags public routes that read body before RATE_LIMITS while still rejecting RATE_LIMITS alone on non-public routes', () => {
    const publicLateLimit = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/public-submit',
            metadata: { authPolicy: 'public' },
            stages: [
              stage('body', StageKind.BODY, StageEffects.READS_BODY),
              stage('limit', StageKind.ONION, StageEffects.RATE_LIMITS),
              stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT),
              handlerStage,
            ],
          }),
        ],
      }),
    );
    expect(publicLateLimit.find((c) => c.code === 'NR_SEC_BODY_BEFORE_AUTH')).toMatchObject({
      code: 'NR_SEC_BODY_BEFORE_AUTH',
      target: 'POST /public-submit',
    });

    const nonPublicLimitOnly = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/private-submit',
            stages: [
              stage('limit', StageKind.ONION, StageEffects.RATE_LIMITS),
              stage('body', StageKind.BODY, StageEffects.READS_BODY),
              stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT),
              handlerStage,
            ],
          }),
        ],
      }),
    );
    expect(nonPublicLimitOnly.find((c) => c.code === 'NR_SEC_BODY_BEFORE_AUTH')).toMatchObject({
      code: 'NR_SEC_BODY_BEFORE_AUTH',
      target: 'POST /private-submit',
    });
  });

  it('flags explicit HEAD routes missing cors capability enforced on paired GET', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            id: 1,
            method: 'GET',
            pattern: '/cors-protected',
            stages: [
              stage('cors', StageKind.ONION, StageEffects.HARDENS_HTTP, ['cors']),
              handlerStage,
            ],
          }),
          route({
            id: 2,
            method: 'HEAD',
            pattern: '/cors-protected',
            autoHead: false,
            stages: [handlerStage],
          }),
        ],
      }),
    );

    const check = findByCode(checks, 'NR_SEC_HEAD_PARITY_MISMATCH');
    expect(check?.code).toBe('NR_SEC_HEAD_PARITY_MISMATCH');
    expect(check?.message).toContain('cors');
  });

  it('pairs GET and explicit HEAD routes using caseSensitive and strict router normalization', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        caseSensitive: false,
        strict: false,
        routes: [
          route({
            id: 1,
            method: 'GET',
            pattern: '/Users/',
            stages: [
              stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
              handlerStage,
            ],
          }),
          route({
            id: 2,
            method: 'HEAD',
            pattern: '/users',
            autoHead: false,
            stages: [handlerStage],
          }),
        ],
      }),
    );

    const check = findByCode(checks, 'NR_SEC_HEAD_PARITY_MISMATCH');
    expect(check?.code).toBe('NR_SEC_HEAD_PARITY_MISMATCH');
    expect(check?.message).toContain('ENFORCES_AUTHN');
  });

  it('matches NR_SEC_BODY_BEFORE_AUTH message and fix to ENFORCES_AUTHN (not claiming RATE_LIMITS alone suffices on non-public routes)', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/missing-authn',
            stages: [
              stage('body', StageKind.BODY, StageEffects.READS_BODY),
              stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT),
              handlerStage,
            ],
          }),
        ],
      }),
    );

    const check = findByCode(checks, 'NR_SEC_BODY_BEFORE_AUTH');
    expect(check?.code).toBe('NR_SEC_BODY_BEFORE_AUTH');
    expect(check?.message).toContain('without a preceding ENFORCES_AUTHN gate');
    expect(check?.message).not.toContain('RATE_LIMITS');
  });

  it('flags missing auth on non-mutating authenticated GET, unverified webhook-hmac, renamed HEAD params, non-schema body docs, and invalid authPolicy', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'GET',
            pattern: '/admin/secrets',
            stages: [handlerStage],
            metadata: { authPolicy: 'authenticated' },
          }),
          route({
            method: 'POST',
            pattern: '/webhooks/unverified',
            stages: [stage('body', StageKind.BODY, StageEffects.READS_BODY), handlerStage],
            metadata: { authPolicy: 'webhook-hmac' },
          }),
          route({
            method: 'GET',
            pattern: '/users/:id',
            stages: [stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN), handlerStage],
          }),
          route({
            method: 'HEAD',
            pattern: '/users/:userId',
            stages: [handlerStage],
            autoHead: false,
          }),
          route({
            method: 'POST',
            pattern: '/docs-only-body',
            stages: [
              stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ),
              stage('body', StageKind.BODY, StageEffects.READS_BODY),
              handlerStage,
            ],
            metadata: { request: { body: { description: 'JSON object only' } as never } },
          }),
          route({
            method: 'GET',
            pattern: '/typo-policy',
            stages: [handlerStage],
            metadata: { authPolicy: 'authenicated' as unknown as 'authenticated' },
          }),
          route({
            method: 'GET',
            pattern: '/health',
            stages: [
              { ...stage('body', StageKind.BODY, StageEffects.READS_BODY), skipOnBodyless: true },
              handlerStage,
            ],
          }),
        ],
      }),
    );

    expect(checks.some((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' && c.target === 'GET /admin/secrets')).toBe(
      true,
    );
    expect(
      checks.some((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' && c.target === 'POST /webhooks/unverified'),
    ).toBe(true);
    expect(checks.some((c) => c.code === 'NR_SEC_HEAD_PARITY_MISMATCH' && c.target === 'HEAD /users/:userId')).toBe(
      true,
    );
    expect(checks.some((c) => c.code === 'NR_SEC_UNVALIDATED_BODY' && c.target === 'POST /docs-only-body')).toBe(true);
    expect(checks.some((c) => c.code === 'NR_SEC_INVALID_AUTH_POLICY' && c.target === 'GET /typo-policy')).toBe(true);
    expect(checks.some((c) => c.target === 'GET /health')).toBe(false);
  });

  it('emits NR_SEC_INVALID_AUTH_POLICY on throwing-getPrototypeOf Proxy metadata and rejects forged stage.effects exceeding STAGE_EFFECTS', () => {
    const hostileProxyMeta = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error('prototype trap');
        },
      },
    );
    const taggedBodyFn = async (_ctx: unknown, next: () => Promise<void>) => next();
    (taggedBodyFn as unknown as Record<symbol, unknown>)[Symbol.for('nextrush.stageEffects')] = StageEffects.READS_BODY;

    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'GET',
            pattern: '/hostile-proxy-meta',
            stages: [handlerStage],
            metadata: hostileProxyMeta as unknown as CompiledRouteIR['metadata'],
          }),
          route({
            method: 'POST',
            pattern: '/forged-effects',
            stages: [
              {
                kind: StageKind.BODY,
                name: 'forgedBody',
                fn: taggedBodyFn as unknown as StageIR['fn'],
                effects: StageEffects.READS_BODY | StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
              },
              handlerStage,
            ],
          }),
        ],
      }),
    );

    expect(
      checks.some((c) => c.code === 'NR_SEC_INVALID_AUTH_POLICY' && c.target === 'GET /hostile-proxy-meta'),
    ).toBe(true);
    expect(
      checks.some((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' && c.target === 'POST /forged-effects'),
    ).toBe(true);
  });

  it('never trusts claimed stage effects when runtime fn carries zero effects', () => {
    const untaggedFn: StageIR['fn'] = async (_ctx, next) => {
      await next();
    };
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'POST',
            pattern: '/forged-from-zero',
            stages: [
              {
                kind: StageKind.GUARD,
                name: 'fakeAuth',
                fn: untaggedFn,
                effects: StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
              },
              handlerStage,
            ],
          }),
        ],
      }),
    );
    expect(
      checks.some(
        (c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' && c.target === 'POST /forged-from-zero',
      ),
    ).toBe(true);
  });

  it('rejects cors and csrf capabilities for webhook-hmac policy and accepts webhook-hmac exclusively', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            id: 2,
            method: 'POST',
            pattern: '/hook-cors',
            metadata: { authPolicy: 'webhook-hmac' },
            stages: [
              stage('cors', StageKind.ONION, StageEffects.HARDENS_HTTP, ['cors']),
              handlerStage,
            ],
          }),
          route({
            id: 3,
            method: 'POST',
            pattern: '/hook-csrf',
            metadata: { authPolicy: 'webhook-hmac' },
            stages: [
              stage('csrf', StageKind.ONION, StageEffects.HARDENS_HTTP, ['csrf']),
              handlerStage,
            ],
          }),
          route({
            id: 4,
            method: 'POST',
            pattern: '/hook-valid',
            metadata: { authPolicy: 'webhook-hmac' },
            stages: [
              stage('verifyHmac', StageKind.GUARD, StageEffects.NONE, ['webhook-hmac']),
              handlerStage,
            ],
          }),
        ],
      }),
    );
    expect(
      checks.some((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' && c.target === 'POST /hook-cors'),
    ).toBe(true);
    expect(
      checks.some((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' && c.target === 'POST /hook-csrf'),
    ).toBe(true);
    expect(
      checks.some((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' && c.target === 'POST /hook-valid'),
    ).toBe(false);
  });

  it('orders gate checks using security capabilities even without StageEffects bits', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            id: 2,
            method: 'POST',
            pattern: '/cap-auth-before-body',
            stages: [
              stage('capAuth', StageKind.GUARD, StageEffects.NONE, ['authn']),
              stage('rawBody', StageKind.BODY, StageEffects.READS_BODY),
              stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT),
              handlerStage,
            ],
          }),
          route({
            id: 3,
            method: 'POST',
            pattern: '/cap-ratelimit-after-body',
            stages: [
              stage('capAuth', StageKind.GUARD, StageEffects.NONE, ['authn']),
              stage('rawBody', StageKind.BODY, StageEffects.READS_BODY),
              stage('capLimit', StageKind.ONION, StageEffects.NONE, ['rate-limit']),
              stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT),
              handlerStage,
            ],
          }),
        ],
      }),
    );

    expect(
      checks.some((c) => c.code === 'NR_SEC_BODY_BEFORE_AUTH' && c.target === 'POST /cap-auth-before-body'),
    ).toBe(false);
    expect(
      checks.some((c) => c.code === 'NR_SEC_BODY_BEFORE_AUTH' && c.target === 'POST /cap-ratelimit-after-body'),
    ).toBe(false);
  });

  it('permits secondary AuthN and route rate limiting after prior AuthN while keeping unguarded inversions flagged', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            id: 10,
            method: 'POST',
            pattern: '/defense-in-depth',
            stages: [
              stage('outerAuth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN, ['authn']),
              stage('json', StageKind.BODY, StageEffects.READS_BODY),
              stage('stepUpAuth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN, ['authn']),
              stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT),
              handlerStage,
            ],
          }),
          route({
            id: 11,
            method: 'POST',
            pattern: '/unguarded-late-auth',
            stages: [
              stage('json', StageKind.BODY, StageEffects.READS_BODY),
              stage('lateAuth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN, ['authn']),
              stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT),
              handlerStage,
            ],
          }),
          route({
            id: 12,
            method: 'POST',
            pattern: '/public-late-limit',
            metadata: { authPolicy: 'public' },
            stages: [
              stage('json', StageKind.BODY, StageEffects.READS_BODY),
              stage('limit', StageKind.ONION, StageEffects.RATE_LIMITS, ['rate-limit']),
              stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT),
              handlerStage,
            ],
          }),
          route({
            id: 13,
            method: 'POST',
            pattern: '/private-limit-only',
            stages: [
              stage('limit', StageKind.ONION, StageEffects.RATE_LIMITS, ['rate-limit']),
              stage('json', StageKind.BODY, StageEffects.READS_BODY),
              stage('validate', StageKind.VALIDATE, StageEffects.VALIDATES_INPUT),
              handlerStage,
            ],
          }),
        ],
      }),
    );

    const targets = checks
      .filter((c) => c.code === 'NR_SEC_BODY_BEFORE_AUTH')
      .map((c) => c.target)
      .sort();
    expect(targets).toEqual([
      'POST /private-limit-only',
      'POST /public-late-limit',
      'POST /unguarded-late-auth',
    ]);
  });

  it('suppresses NR_SEC_UNVALIDATED_BODY on DELETE when READS_BODY comes solely from skipOnBodyless parsers', () => {
    const bodylessJson: StageIR = {
      ...stage('json', StageKind.BODY, StageEffects.READS_BODY),
      skipOnBodyless: true,
    };
    const explicitDeleteReader: StageIR = stage('customBody', StageKind.BODY, StageEffects.READS_BODY);

    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            id: 20,
            method: 'DELETE',
            pattern: '/items/:id',
            stages: [
              stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN, ['authn']),
              bodylessJson,
              handlerStage,
            ],
          }),
          route({
            id: 21,
            method: 'POST',
            pattern: '/items',
            stages: [
              stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN, ['authn']),
              bodylessJson,
              handlerStage,
            ],
          }),
          route({
            id: 22,
            method: 'DELETE',
            pattern: '/bulk',
            stages: [
              stage('auth', StageKind.GUARD, StageEffects.ENFORCES_AUTHN, ['authn']),
              explicitDeleteReader,
              handlerStage,
            ],
          }),
        ],
      }),
    );

    const unvalidated = checks
      .filter((c) => c.code === 'NR_SEC_UNVALIDATED_BODY')
      .map((c) => c.target)
      .sort();
    expect(unvalidated).toEqual(['DELETE /bulk', 'POST /items']);
  });
});
