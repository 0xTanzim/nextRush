import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { errorHandler } from '@nextrush/errors';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import {
  GUARD_DENY_STATUS_KEY,
  MIDDLEWARE_NAME_KEY,
  StageEffects,
  classifyStageEffects,
} from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import {
  AuthPolicy,
  Controller,
  Get,
  Post,
  Public,
  UseGuard,
  registerControllers,
} from '@nextrush/class';
import { InternalServerError } from '@nextrush/errors';
import {
  isAuthError,
  authenticate,
  authorize,
  composeProviders,
  createAuth,
  forbidImpersonation,
  getAuth,
  requirePermission,
  resolveAuthority,
  type AuthAuditEvent,
  type AuthContext,
  type AuthProvider,
  type AuthorityResolver,
  type TenantScope,
} from '../index.js';
import {
  CurrentAuth,
  CurrentScope,
  createAuthGuard,
  createAuthorityGuard,
  createAuthorizeGuard,
  createClassAuthGuard,
} from '../class.js';
import { createTestAuthContext, mockAuthProvider, mockAuthorityResolver } from '../testing.js';

interface AxDoctorReport {
  readonly checks: readonly {
    readonly code: string;
    readonly severity?: string;
    readonly target: string;
    readonly message: string;
  }[];
}

interface AxTraceReport {
  readonly status: number;
  readonly hops: readonly { readonly name: string }[];
}

interface AxEngine {
  doctor(
    app: ReturnType<typeof createApp>,
    options?: { readonly profile?: string }
  ): AxDoctorReport;
  trace(
    app: ReturnType<typeof createApp>,
    path: string,
    options?: { readonly method?: string }
  ): Promise<AxTraceReport>;
}

const AX_SOURCE_ENTRY = new URL('../../../../ax/src/index.js', import.meta.url).href;
const { doctor, trace } = (await import(AX_SOURCE_ENTRY)) as AxEngine;

interface ErrorBody {
  readonly schema: string;
  readonly error: string;
  readonly code: string;
  readonly message: string;
  readonly status: number;
  readonly fix?: string;
}

function makeApp() {
  const app = createApp({ router: createRouter() });
  app.use(errorHandler({ logMinStatus: 500 }));
  return app;
}

function createScenarioDeps(auditBucket: AuthAuditEvent[], now = 1_700_000_000_000) {
  const bearerProvider = mockAuthProvider(
    (ctx) => {
      const authHeader = ctx.get('authorization');
      if (authHeader === undefined) {
        return { status: 'abstain', reason: 'no bearer header' };
      }
      if (authHeader === 'Bearer bad') {
        return {
          status: 'unauthenticated',
          code: 'AUTH_INVALID_CREDENTIALS',
          reason: 'Token rejected',
        };
      }
      if (authHeader === 'Bearer boom') {
        throw new Error('provider boom');
      }
      if (authHeader === 'Bearer expired-imp') {
        return {
          status: 'authenticated',
          auth: createTestAuthContext({
            provider: 'bearer',
            principal: { id: 'u-imp' },
            impersonation: {
              actorId: 'admin-1',
              reason: 'ticket',
              expiresAt: now - 10,
              allowedActions: [],
            },
          }),
        };
      }
      if (authHeader === 'Bearer imp-ok') {
        return {
          status: 'authenticated',
          auth: createTestAuthContext({
            provider: 'bearer',
            principal: { id: 'u-imp' },
            roles: ['owner'],
            permissions: ['billing:delete'],
            impersonation: {
              actorId: 'admin-1',
              reason: 'ticket',
              expiresAt: now + 60_000,
              allowedActions: ['read'],
            },
          }),
        };
      }
      if (authHeader === 'Bearer valid') {
        return {
          status: 'authenticated',
          auth: createTestAuthContext({
            provider: 'bearer',
            principal: {
              id: 'u-1',
              roles: ['stale-owner'],
              permissions: ['stale:all'],
              claims: { sub: 'u-1' },
            },
            roles: ['stale-owner'],
            permissions: ['stale:all'],
          }),
        };
      }
      if (authHeader === 'Bearer no-member') {
        return {
          status: 'authenticated',
          auth: createTestAuthContext({ provider: 'bearer', principal: { id: 'u-outsider' } }),
        };
      }
      if (authHeader === 'Bearer auth-fail') {
        return {
          status: 'authenticated',
          auth: createTestAuthContext({ provider: 'bearer', principal: { id: 'u-fail' } }),
        };
      }
      return { status: 'abstain' };
    },
    { name: 'bearer' }
  );

  const authorityResolver = mockAuthorityResolver(
    ({ auth, requested }) => {
      if (auth.principal.id === 'u-outsider') {
        return { status: 'not_member', reason: 'Not a member of tenant' };
      }
      if (auth.principal.id === 'u-fail') {
        throw new Error('authority db down');
      }
      const tenantId = requested?.tenantId ?? 'tenant-a';
      return {
        status: 'active',
        scope: { tenantId, path: [{ kind: 'branch', id: 'branch-1' }] },
        roles: ['editor'],
        permissions: ['students:write'],
        authorityVersion: 7,
      };
    },
    { name: 'membership' }
  );

  const extractRequested = (ctx: { get(name: string): string | undefined }) => {
    const reqTenant = ctx.get('x-tenant-id');
    return reqTenant !== undefined ? { tenantId: reqTenant } : undefined;
  };

  const crossTenantEvaluator = (ctx: { get(name: string): string | undefined }) => {
    const targetTenant = ctx.get('x-resource-tenant');
    if (targetTenant === 'tenant-b') {
      return {
        allow: false,
        reasonCode: 'AUTHZ_CROSS_TENANT_DENIED',
        reason: 'Cross-tenant resource',
        crossTenant: true,
      };
    }
    if (targetTenant === 'eval-throw') {
      throw new Error('policy engine crashed');
    }
    if (targetTenant === 'eval-timeout') {
      return new Promise<boolean>(() => {});
    }
    if (targetTenant === 'eval-deny') {
      return false;
    }
    return true;
  };

  const auditOpts = {
    clock: () => now,
    onDecision: (event: AuthAuditEvent) => {
      auditBucket.push(event);
    },
  };

  return {
    provider: composeProviders([bearerProvider], { name: 'app-provider' }),
    authorityResolver,
    extractRequested,
    crossTenantEvaluator,
    auditOpts,
  };
}

describe('@nextrush/auth/class differential parity with functional track', () => {
  it('stamps expected StageEffects, GUARD_DENY_STATUS_KEY, and MIDDLEWARE_NAME_KEY on every guard wrapper', () => {
    const provider = mockAuthProvider({ status: 'abstain' }, { name: 'jwt' });
    const resolver = mockAuthorityResolver(
      { status: 'active', scope: { tenantId: 't1' }, roles: [], permissions: [] },
      { name: 'org-member' }
    );
    const evaluator = requirePermission('docs:write');

    const authRequired = createAuthGuard(provider);
    expect(classifyStageEffects(authRequired as unknown as Middleware)).toBe(
      StageEffects.PARSES_IDENTITY | StageEffects.ENFORCES_AUTHN
    );
    expect((authRequired as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]).toBe(401);
    expect((authRequired as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe(
      'auth:jwt:required'
    );

    const authOptional = createAuthGuard(provider, { mode: 'optional' });
    expect(classifyStageEffects(authOptional as unknown as Middleware)).toBe(
      StageEffects.PARSES_IDENTITY
    );
    expect((authOptional as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]).toBe(401);
    expect((authOptional as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe(
      'auth:jwt:optional'
    );

    const authorityGuard = createAuthorityGuard(resolver);
    expect(classifyStageEffects(authorityGuard as unknown as Middleware)).toBe(
      StageEffects.PARSES_IDENTITY | StageEffects.ENFORCES_AUTHZ
    );
    expect((authorityGuard as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]).toBe(403);
    expect((authorityGuard as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe(
      'authority:org-member'
    );

    const authzDefault = createAuthorizeGuard(evaluator);
    expect(classifyStageEffects(authzDefault as unknown as Middleware)).toBe(
      StageEffects.ENFORCES_AUTHZ
    );
    expect((authzDefault as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]).toBe(403);
    expect((authzDefault as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe(
      'authz:requirePermission'
    );

    const authzMasked = createAuthorizeGuard(() => false, { crossTenantDenialMode: '404' });
    expect(classifyStageEffects(authzMasked as unknown as Middleware)).toBe(
      StageEffects.ENFORCES_AUTHZ
    );
    expect((authzMasked as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]).toBe(404);
    expect((authzMasked as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe(
      'authorize'
    );

    const auth = createAuth({
      provider,
      authority: resolver,
      defaults: { crossTenantDenialMode: '404' },
    });
    const combined = createClassAuthGuard(auth, evaluator);
    expect(classifyStageEffects(combined as unknown as Middleware)).toBe(
      StageEffects.PARSES_IDENTITY | StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ
    );
    expect((combined as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]).toBe(404);
    expect(typeof (combined as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe(
      'string'
    );
  });

  it('matches functional track identically on 200, 401, 403, 404, 500, and 503 via toFetchHandler(app)', async () => {
    const funcAudit: AuthAuditEvent[] = [];
    const classAudit: AuthAuditEvent[] = [];
    const funcDeps = createScenarioDeps(funcAudit);
    const classDeps = createScenarioDeps(classAudit);

    const funcApp = makeApp();
    funcApp.get('/health', { authPolicy: 'public' }, (ctx) => {
      ctx.json({ ok: true });
    });
    funcApp.post(
      '/students',
      { authPolicy: 'authorized' },
      authenticate(funcDeps.provider, { ...funcDeps.auditOpts }),
      resolveAuthority(funcDeps.authorityResolver, {
        ...funcDeps.auditOpts,
        extractRequestedScope: funcDeps.extractRequested,
      }),
      authorize(requirePermission('students:write'), { ...funcDeps.auditOpts }),
      authorize(funcDeps.crossTenantEvaluator, {
        ...funcDeps.auditOpts,
        crossTenantDenialMode: '404',
        timeoutMs: 30,
      }),
      (ctx) => {
        const auth = getAuth(ctx);
        ctx.json({
          actorId: auth?.status === 'authenticated' ? auth.principal.id : undefined,
          roles: auth?.status === 'authenticated' ? auth.roles : undefined,
          permissions: auth?.status === 'authenticated' ? auth.permissions : undefined,
          scope: auth?.status === 'authenticated' ? auth.scope : undefined,
          authoritySource: auth?.status === 'authenticated' ? auth.authoritySource : undefined,
          authorityVersion: auth?.status === 'authenticated' ? auth.authorityVersion : undefined,
        });
      }
    );
    funcApp.post(
      '/no-imp',
      { authPolicy: 'authorized' },
      authenticate(funcDeps.provider, { ...funcDeps.auditOpts }),
      resolveAuthority(funcDeps.authorityResolver, { ...funcDeps.auditOpts }),
      authorize(forbidImpersonation(), { ...funcDeps.auditOpts }),
      (ctx) => {
        ctx.json({ ok: true });
      }
    );

    const funcAuthFacade = createAuth({
      provider: funcDeps.provider,
      authority: funcDeps.authorityResolver,
      defaults: { ...funcDeps.auditOpts, crossTenantDenialMode: '404', timeoutMs: 30 },
    });
    funcApp.post(
      '/facade',
      { authPolicy: 'authorized' },
      funcAuthFacade.protect(funcDeps.crossTenantEvaluator),
      (ctx) => {
        const auth = getAuth(ctx);
        ctx.json({
          actorId: auth?.status === 'authenticated' ? auth.principal.id : undefined,
          scope: auth?.status === 'authenticated' ? auth.scope : undefined,
        });
      }
    );

    const classAuthGuard = createAuthGuard(classDeps.provider, { ...classDeps.auditOpts });
    const classAuthorityGuard = createAuthorityGuard(
      classDeps.authorityResolver,
      classDeps.extractRequested,
      { ...classDeps.auditOpts }
    );
    const classPermGuard = createAuthorizeGuard(requirePermission('students:write'), {
      ...classDeps.auditOpts,
    });
    const classPolicyGuard = createAuthorizeGuard(classDeps.crossTenantEvaluator, {
      ...classDeps.auditOpts,
      crossTenantDenialMode: '404',
      timeoutMs: 30,
    });
    const classNoImpGuard = createAuthorizeGuard(forbidImpersonation(), {
      ...classDeps.auditOpts,
    });
    const classAuthFacade = createAuth({
      provider: classDeps.provider,
      authority: classDeps.authorityResolver,
      defaults: { ...classDeps.auditOpts, crossTenantDenialMode: '404', timeoutMs: 30 },
    });
    const combinedFacadeGuard = createClassAuthGuard(
      classAuthFacade,
      classDeps.crossTenantEvaluator
    );
    const combinedConfigGuard = createClassAuthGuard(
      {
        provider: classDeps.provider,
        authority: classDeps.authorityResolver,
        defaults: { ...classDeps.auditOpts, crossTenantDenialMode: '404', timeoutMs: 30 },
      },
      { evaluate: classDeps.crossTenantEvaluator }
    );

    @Controller()
    class StudentController {
      @Get('/health')
      @Public()
      health() {
        return { ok: true };
      }

      @Post('/students')
      @AuthPolicy('authorized')
      @UseGuard(classAuthGuard, classAuthorityGuard, classPermGuard, classPolicyGuard)
      create(
        @CurrentAuth() auth: Extract<AuthContext, { status: 'authenticated' }>,
        @CurrentScope() scope: TenantScope
      ) {
        return {
          actorId: auth.principal.id,
          roles: auth.roles,
          permissions: auth.permissions,
          scope,
          authoritySource: auth.authoritySource,
          authorityVersion: auth.authorityVersion,
        };
      }

      @Post('/no-imp')
      @AuthPolicy('authorized')
      @UseGuard(classAuthGuard, classAuthorityGuard, classNoImpGuard)
      noImp() {
        return { ok: true };
      }

      @Post('/facade')
      @AuthPolicy('authorized')
      @UseGuard(combinedFacadeGuard)
      facade(
        @CurrentAuth() auth: Extract<AuthContext, { status: 'authenticated' }>,
        @CurrentScope() scope: TenantScope
      ) {
        return {
          actorId: auth.principal.id,
          scope,
        };
      }

      @Post('/facade-config')
      @AuthPolicy('authorized')
      @UseGuard(combinedConfigGuard)
      facadeConfig(
        @CurrentAuth() auth: Extract<AuthContext, { status: 'authenticated' }>,
        @CurrentScope() scope: TenantScope
      ) {
        return {
          actorId: auth.principal.id,
          scope,
        };
      }
    }

    const classApp = makeApp();
    registerControllers(classApp, [StudentController]);

    await funcApp.ready();
    await classApp.ready();

    const funcHandler = toFetchHandler(funcApp);
    const classHandler = toFetchHandler(classApp);

    const cases: readonly {
      readonly label: string;
      readonly path: string;
      readonly headers?: Record<string, string>;
      readonly expectedStatus: number;
      readonly expectedCode?: string;
    }[] = [
      {
        label: '200 authenticated + canonical authority + authorized',
        path: '/students',
        headers: { authorization: 'Bearer valid', 'x-tenant-id': 'tenant-a' },
        expectedStatus: 200,
      },
      {
        label: '401 missing credentials',
        path: '/students',
        expectedStatus: 401,
        expectedCode: 'AUTH_REQUIRED',
      },
      {
        label: '401 invalid credentials',
        path: '/students',
        headers: { authorization: 'Bearer bad' },
        expectedStatus: 401,
        expectedCode: 'AUTH_INVALID_CREDENTIALS',
      },
      {
        label: '401 expired impersonation',
        path: '/students',
        headers: { authorization: 'Bearer expired-imp' },
        expectedStatus: 401,
        expectedCode: 'AUTH_IMPERSONATION_EXPIRED',
      },
      {
        label: '403 not_member authority denial',
        path: '/students',
        headers: { authorization: 'Bearer no-member' },
        expectedStatus: 403,
        expectedCode: 'AUTHZ_SCOPE_DENIED',
      },
      {
        label: '403 policy function denial',
        path: '/students',
        headers: { authorization: 'Bearer valid', 'x-resource-tenant': 'eval-deny' },
        expectedStatus: 403,
        expectedCode: 'AUTHZ_DENIED',
      },
      {
        label: '403 forbid impersonation',
        path: '/no-imp',
        headers: { authorization: 'Bearer imp-ok' },
        expectedStatus: 403,
        expectedCode: 'AUTH_IMPERSONATION_FORBIDDEN',
      },
      {
        label: '404 masked cross-tenant denial',
        path: '/students',
        headers: { authorization: 'Bearer valid', 'x-resource-tenant': 'tenant-b' },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        label: '500 provider crash',
        path: '/students',
        headers: { authorization: 'Bearer boom' },
        expectedStatus: 500,
        expectedCode: 'AUTH_PROVIDER_FAILED',
      },
      {
        label: '500 authority resolver crash',
        path: '/students',
        headers: { authorization: 'Bearer auth-fail' },
        expectedStatus: 500,
        expectedCode: 'AUTHZ_AUTHORITY_FAILED',
      },
      {
        label: '500 policy evaluator crash',
        path: '/students',
        headers: { authorization: 'Bearer valid', 'x-resource-tenant': 'eval-throw' },
        expectedStatus: 500,
        expectedCode: 'AUTHZ_EVALUATION_FAILED',
      },
      {
        label: '503 policy evaluator timeout',
        path: '/students',
        headers: { authorization: 'Bearer valid', 'x-resource-tenant': 'eval-timeout' },
        expectedStatus: 503,
        expectedCode: 'AUTHZ_EVALUATOR_TIMEOUT',
      },
      {
        label: '200 facade guard parity',
        path: '/facade',
        headers: { authorization: 'Bearer valid', 'x-tenant-id': 'tenant-a' },
        expectedStatus: 200,
      },
      {
        label: '404 facade cross-tenant masking parity',
        path: '/facade',
        headers: { authorization: 'Bearer valid', 'x-resource-tenant': 'tenant-b' },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
    ];

    for (const c of cases) {
      const fRes = await funcHandler(
        new Request(`http://localhost${c.path}`, { method: 'POST', headers: c.headers })
      );
      const cRes = await classHandler(
        new Request(`http://localhost${c.path}`, { method: 'POST', headers: c.headers })
      );
      const fBody = (await fRes.json()) as Record<string, unknown>;
      const cBody = (await cRes.json()) as Record<string, unknown>;

      expect(fRes.status, `${c.label} (functional status)`).toBe(c.expectedStatus);
      expect(cRes.status, `${c.label} (class status)`).toBe(fRes.status);
      if (c.expectedCode !== undefined) {
        expect((fBody as unknown as ErrorBody).code, `${c.label} (functional code)`).toBe(
          c.expectedCode
        );
        expect((cBody as unknown as ErrorBody).code, `${c.label} (class code)`).toBe(
          (fBody as unknown as ErrorBody).code
        );
      } else {
        expect(cBody, `${c.label} (body parity)`).toEqual(fBody);
      }
      if (c.expectedStatus === 404) {
        expect((cBody as unknown as ErrorBody).fix).toBeUndefined();
      }
    }

    const configRes = await classHandler(
      new Request('http://localhost/facade-config', {
        method: 'POST',
        headers: { authorization: 'Bearer valid', 'x-tenant-id': 'tenant-a' },
      })
    );
    expect(configRes.status).toBe(200);
    expect(await configRes.json()).toEqual({
      actorId: 'u-1',
      scope: { tenantId: 'tenant-a', path: [{ kind: 'branch', id: 'branch-1' }] },
    });

    const funcCrossTenantAudit = funcAudit.find(
      (e) => e.stage === 'authorize' && e.crossTenant === true
    );
    const classCrossTenantAudit = classAudit.find(
      (e) => e.stage === 'authorize' && e.crossTenant === true
    );
    expect(funcCrossTenantAudit?.reasonCode).toBe('AUTHZ_CROSS_TENANT_DENIED');
    expect(classCrossTenantAudit?.reasonCode).toBe('AUTHZ_CROSS_TENANT_DENIED');

    const funcDoctor = doctor(funcApp, { profile: 'strict-api' });
    const classDoctor = doctor(classApp, { profile: 'strict-api' });

    expect(funcDoctor.checks.filter((c) => c.code === 'NR_SEC_OPAQUE_GUARD')).toEqual([]);
    expect(classDoctor.checks.filter((c) => c.code === 'NR_SEC_OPAQUE_GUARD')).toEqual([]);

    for (const target of ['POST /students', 'POST /no-imp', 'POST /facade', 'POST /facade-config']) {
      expect(
        classDoctor.checks.filter(
          (c) =>
            c.target === target &&
            (c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' ||
              c.code === 'NR_SEC_UNAUTHORIZED_MUTATION')
        )
      ).toEqual([]);
    }
    expect(
      funcDoctor.checks.filter(
        (c) =>
          c.target === 'POST /students' &&
          (c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' ||
            c.code === 'NR_SEC_UNAUTHORIZED_MUTATION')
      )
    ).toEqual([]);

    const funcTrace = await trace(funcApp, '/health', { method: 'GET' });
    const classTrace = await trace(classApp, '/health', { method: 'GET' });
    expect(funcTrace.status).toBe(200);
    expect(classTrace.status).toBe(200);

    const funcUnauthTrace = await trace(funcApp, '/students', { method: 'POST' });
    const classUnauthTrace = await trace(classApp, '/students', { method: 'POST' });
    expect(funcUnauthTrace.status).toBe(401);
    expect(classUnauthTrace.status).toBe(401);
    expect(classUnauthTrace.hops.map((h) => h.name)).toContain('auth:app-provider:required');
  });

  it('fails closed in @CurrentAuth() and @CurrentScope() when auth or scope is absent', async () => {
    const authOnlyProvider = mockAuthProvider({
      status: 'authenticated',
      auth: createTestAuthContext({ provider: 'jwt', principal: { id: 'u-no-scope' } }),
    });
    const optionalProvider = mockAuthProvider((ctx) =>
      ctx.get('authorization') === 'Bearer bad'
        ? { status: 'unauthenticated', code: 'AUTH_INVALID_CREDENTIALS', reason: 'bad' }
        : { status: 'abstain' }
    );

    @Controller()
    class DecoratorController {
      @Get('/missing-auth')
      @Public()
      missingAuth(@CurrentAuth() auth: AuthContext) {
        return { auth };
      }

      @Get('/optional-auth')
      @Public()
      @UseGuard(createAuthGuard(optionalProvider, { mode: 'optional' }))
      optionalAuth(
        @CurrentAuth({ required: false }) auth: AuthContext | undefined,
        @CurrentScope({ required: false }) scope: TenantScope | undefined
      ) {
        return { status: auth?.status ?? 'none', hasScope: scope !== undefined };
      }

      @Get('/missing-scope-unauth')
      @Public()
      missingScopeUnauth(@CurrentScope() scope: TenantScope) {
        return { scope };
      }

      @Get('/missing-scope-authed')
      @Public()
      @UseGuard(createAuthGuard(authOnlyProvider))
      missingScopeAuthed(@CurrentScope() scope: TenantScope) {
        return { scope };
      }
    }

    const app = makeApp();
    registerControllers(app, [DecoratorController]);
    await app.ready();
    const handler = toFetchHandler(app);

    const missingAuthRes = await handler(new Request('http://localhost/missing-auth'));
    expect(missingAuthRes.status).toBe(401);
    expect(((await missingAuthRes.json()) as ErrorBody).code).toBe('AUTH_REQUIRED');

    const optionalAnonRes = await handler(new Request('http://localhost/optional-auth'));
    expect(optionalAnonRes.status).toBe(200);
    expect(await optionalAnonRes.json()).toEqual({ status: 'unauthenticated', hasScope: false });

    const optionalBadRes = await handler(
      new Request('http://localhost/optional-auth', { headers: { authorization: 'Bearer bad' } })
    );
    expect(optionalBadRes.status).toBe(401);
    expect(((await optionalBadRes.json()) as ErrorBody).code).toBe('AUTH_INVALID_CREDENTIALS');

    const missingScopeUnauthRes = await handler(
      new Request('http://localhost/missing-scope-unauth')
    );
    expect(missingScopeUnauthRes.status).toBe(401);
    expect(((await missingScopeUnauthRes.json()) as ErrorBody).code).toBe('AUTH_REQUIRED');

    const missingScopeAuthedRes = await handler(
      new Request('http://localhost/missing-scope-authed')
    );
    expect(missingScopeAuthedRes.status).toBe(403);
    expect(((await missingScopeAuthedRes.json()) as ErrorBody).code).toBe('AUTHZ_SCOPE_DENIED');
  });

  it('rejects downgrading mandatoryAudit and rejects invalid optional+evaluate guard config', async () => {
    const provider = mockAuthProvider({ status: 'abstain' });
    const guard = createClassAuthGuard(
      {
        provider,
        defaults: {
          mandatoryAudit: true,
          onDecision: () => {
            throw new Error('audit sink down');
          },
        },
      },
      { mandatoryAudit: false }
    );

    let auditErr: unknown;
    try {
      await guard({
        method: 'GET',
        path: '/audit-check',
        url: 'http://localhost/audit-check',
        params: {},
        query: {},
        headers: {},
        body: undefined,
        state: {},
        metadata: new Map(),
        get: () => undefined,
        getMetadata: () => undefined,
        hasMetadata: () => false,
      });
    } catch (err) {
      auditErr = err;
    }
    expect(auditErr).toBeInstanceOf(InternalServerError);
    expect(isAuthError(auditErr)).toBe(true);
    expect((auditErr as InternalServerError).code).toBe('AUTHZ_AUDIT_FAILED');
    expect((auditErr as InternalServerError).status).toBe(500);

    expect(() =>
      createClassAuthGuard(
        { provider },
        { mode: 'optional', evaluate: () => true } as never
      )
    ).toThrow(InternalServerError);
  });

  it('propagates role and permission generics through class guard factories', () => {
    type Role = 'reader' | 'admin';
    type Permission = 'docs:read' | 'docs:write';

    const typedProvider: AuthProvider<Role, Permission> = {
      name: 'typed-jwt',
      authenticate: () => ({ status: 'abstain' }),
    };
    const typedResolver: AuthorityResolver<Role, Permission> = {
      name: 'typed-authority',
      resolve: () => ({
        status: 'active',
        scope: { tenantId: 't1' },
        roles: ['reader'],
        permissions: ['docs:read'],
      }),
    };
    const typedEvaluator = requirePermission<Permission, Role>('docs:write');

    const typedAuth = createAuth<Role, Permission>({
      provider: typedProvider,
      authority: typedResolver,
    });

    const authGuard = createAuthGuard(typedProvider);
    const authorityGuard = createAuthorityGuard(typedResolver);
    const authorizeGuard = createAuthorizeGuard(typedEvaluator);
    const classGuardRequired = createClassAuthGuard(typedAuth);
    const classGuardWithEval = createClassAuthGuard(typedAuth, typedEvaluator);
    const classGuardWithOpts = createClassAuthGuard(typedAuth, {
      evaluate: typedEvaluator,
      crossTenantDenialMode: '404',
    });
    const classGuardOptional = createClassAuthGuard(typedAuth, { mode: 'optional' });
    const classGuardFromConfig = createClassAuthGuard({
      provider: typedProvider,
      authority: typedResolver,
    });

    for (const guard of [
      authGuard,
      authorityGuard,
      authorizeGuard,
      classGuardRequired,
      classGuardWithEval,
      classGuardWithOpts,
      classGuardOptional,
      classGuardFromConfig,
    ]) {
      expect(typeof guard).toBe('function');
      expect(typeof guard.canActivate).toBe('function');
    }
  });

  it('re-exports Public and AuthPolicy identically from @nextrush/auth/class', async () => {
    const authClassMod = (await import('../class.js')) as Record<string, unknown>;
    const classMod = await import('@nextrush/class');

    expect(authClassMod.Public).toBe(classMod.Public);
    expect(authClassMod.AuthPolicy).toBe(classMod.AuthPolicy);
  });
});
