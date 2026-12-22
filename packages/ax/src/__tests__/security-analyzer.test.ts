import {
  CURRENT_IR_SCHEMA_VERSION,
  StageEffects,
  StageKind,
  type CompiledApp,
  type CompiledRouteIR,
  type DoctorCheck,
  type HttpMethod,
  type IrDiagnostic,
  type StageIR,
  type StageKindValue,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { analyzeSecurityPolicy } from '../security-analyzer';

const okHandler: CompiledRouteIR['handler'] = (ctx) => ctx.json({ ok: true });

const handlerStage: StageIR = {
  kind: StageKind.HANDLER,
  name: 'handler',
  fn: okHandler,
};

function stage(name: string, kind: StageKindValue, effects: number): StageIR {
  const fn: StageIR['fn'] = async (_ctx, next) => {
    await next();
  };
  return { kind, name, fn, effects };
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
      strict: false,
      caseSensitive: true,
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
    stage('verifyHmac', StageKind.GUARD, StageEffects.ENFORCES_AUTHN),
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
    expect(check).toBeDefined();
    expect(check?.severity).toBe('warning');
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
    expect(check).toBeDefined();
    expect(check?.severity).toBe('warning');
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

    expect(findByCode(checks, 'NR_SEC_UNAUTHENTICATED_MUTATION')).toBeDefined();
    expect(findByCode(checks, 'NR_SEC_UNVALIDATED_BODY')).toBeDefined();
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
    expect(check).toBeDefined();
    expect(check?.confidence).toBe('medium');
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
    expect(check).toBeDefined();
    expect(check?.confidence).toBe('high');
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
    expect(check).toBeDefined();
    expect(check?.confidence).toBe('medium');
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
    expect(check).toBeDefined();
    expect(check?.confidence).toBe('medium');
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
    expect(check).toBeDefined();
    expect(check?.confidence).toBe('low');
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
      state: 'observed',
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
        state: 'observed',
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
        state: 'observed',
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

  it('skips auto-generated HEAD mirror routes', () => {
    const checks = analyzeSecurityPolicy(
      compiledApp({
        routes: [
          route({
            method: 'GET',
            pattern: '/items',
            autoHead: true,
            stages: [stage('body', StageKind.BODY, StageEffects.READS_BODY), handlerStage],
          }),
        ],
      }),
    );

    expect(checks).toEqual([]);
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
});
