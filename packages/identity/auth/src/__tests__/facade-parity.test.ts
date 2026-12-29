import { describe, expect, it, vi } from 'vitest';
import { GUARD_DENY_STATUS_KEY, MIDDLEWARE_NAME_KEY } from '@nextrush/stage-meta';
import {
  authenticate,
  authorize,
  composeProviders,
  createAuth,
  getAuth,
  requirePermission,
  resolveAuthority,
  type AuthAuditEvent,
} from '../index.js';
import { createTestAuthContext, mockAuthProvider, mockAuthorityResolver } from '../testing.js';
import { catchMiddlewareError, createMockContext, runMiddleware } from './_helpers.js';

describe('createAuth facade parity with composed primitives', () => {
  it('matches primitives on authenticated canonical replacement, roles/perms, and getAuth(ctx)', async () => {
    const provider = mockAuthProvider({
      status: 'authenticated',
      auth: createTestAuthContext({
        provider: 'jwt',
        roles: ['owner'],
        permissions: ['billing:delete'],
        principal: { id: 'u-1', roles: ['owner'], permissions: ['billing:delete'], claims: { sub: 'u-1' } },
      }),
    });
    const authority = mockAuthorityResolver({
      status: 'active',
      scope: { tenantId: 'tenant-a' },
      roles: ['editor'],
      permissions: ['docs:write'],
      authorityVersion: 2,
    });

    const auth = createAuth({ provider, authority });

    const ctxFacade = createMockContext();
    const nextFacade = vi.fn(async () => {});
    await auth.protect(requirePermission('docs:write'))(ctxFacade, nextFacade);

    const ctxPrim = createMockContext();
    const nextPrim = vi.fn(async () => {});
    await authenticate(provider)(ctxPrim, async () => {
      await resolveAuthority(authority)(ctxPrim, async () => {
        await authorize(requirePermission('docs:write'))(ctxPrim, nextPrim);
      });
    });

    expect(nextFacade).toHaveBeenCalledTimes(1);
    expect(nextPrim).toHaveBeenCalledTimes(1);
    expect(getAuth(ctxFacade)).toEqual(getAuth(ctxPrim));
  });

  it('matches primitives on 401 invalid credentials in optional mode (never falls back to anonymous)', async () => {
    const expiredBearer = mockAuthProvider(
      { status: 'unauthenticated', code: 'AUTH_INVALID_CREDENTIALS', reason: 'expired token' },
      { name: 'bearer' }
    );
    const cookie = mockAuthProvider(
      { status: 'authenticated', auth: createTestAuthContext({ provider: 'cookie' }) },
      { name: 'cookie' }
    );
    const composed = composeProviders([expiredBearer, cookie]);
    const auth = createAuth({ provider: composed });

    const facadeErr = (await catchMiddlewareError(
      auth.optional(),
      createMockContext(),
      async () => {}
    )) as { status: number; code: string };
    const primErr = (await catchMiddlewareError(
      authenticate(composed, { mode: 'optional' }),
      createMockContext(),
      async () => {}
    )) as { status: number; code: string };

    expect(facadeErr.status).toBe(401);
    expect(facadeErr.status).toBe(primErr.status);
    expect(facadeErr.code).toBe(primErr.code);
  });

  it('matches primitives on 403 denied and 404 crossTenantDenialMode', async () => {
    const provider = mockAuthProvider({
      status: 'authenticated',
      auth: createTestAuthContext({ scope: { tenantId: 'tenant-a' } }),
    });
    const eventsFacade: AuthAuditEvent[] = [];
    const eventsPrim: AuthAuditEvent[] = [];
    const evaluator = () => ({ allow: false, reasonCode: 'AUTHZ_CROSS_TENANT_DENIED', crossTenant: true });

    const auth = createAuth({
      provider,
      defaults: { crossTenantDenialMode: '404', onDecision: (e) => void eventsFacade.push(e) },
    });

    const facadeErr = (await catchMiddlewareError(
      auth.protect(evaluator),
      createMockContext(),
      async () => {}
    )) as { status: number; code: string };
    const primCtx = createMockContext();
    const primErr = (await catchMiddlewareError(
      authenticate(provider, { onDecision: (e) => void eventsPrim.push(e) }),
      primCtx,
      () =>
        authorize(evaluator, {
          crossTenantDenialMode: '404',
          onDecision: (e) => void eventsPrim.push(e),
        })(primCtx, async () => {}) as Promise<void>
    )) as { status: number; code: string };

    expect(facadeErr.status).toBe(404);
    expect(facadeErr.code).toBe('NOT_FOUND');
    expect(facadeErr.status).toBe(primErr.status);
    expect(facadeErr.code).toBe(primErr.code);

    const facadeAuthzEvent = eventsFacade.find((e) => e.stage === 'authorize');
    const primAuthzEvent = eventsPrim.find((e) => e.stage === 'authorize');
    expect(facadeAuthzEvent?.decision).toBe('deny');
    expect(facadeAuthzEvent?.reasonCode).toBe('AUTHZ_CROSS_TENANT_DENIED');
    expect(facadeAuthzEvent?.reasonCode).toBe(primAuthzEvent?.reasonCode);
    expect(eventsFacade.map((e) => [e.stage, e.decision, e.reasonCode])).toEqual(
      eventsPrim.map((e) => [e.stage, e.decision, e.reasonCode])
    );
  });

  it('runs optional() with authority only when authenticated and skips authority on abstain', async () => {
    const authoritySpy = vi.fn(() => ({
      status: 'active' as const,
      scope: { tenantId: 'tenant-live' },
      roles: ['member'],
      permissions: ['docs:read'],
    }));
    const authedAuth = createAuth({
      provider: mockAuthProvider({
        status: 'authenticated',
        auth: createTestAuthContext({ roles: ['stale'], permissions: ['*'] }),
      }),
      authority: authoritySpy,
    });

    const authedCtx = createMockContext();
    await authedAuth.optional()(authedCtx, async () => {});
    expect(authoritySpy).toHaveBeenCalledTimes(1);
    expect(getAuth(authedCtx)).toMatchObject({
      status: 'authenticated',
      roles: ['member'],
      permissions: ['docs:read'],
      authoritySource: 'authority',
    });

    const abstainAuthoritySpy = vi.fn(() => ({
      status: 'active' as const,
      scope: { tenantId: 'tenant-live' },
      roles: [],
      permissions: [],
    }));
    const anonAuth = createAuth({
      provider: mockAuthProvider({ status: 'abstain' }),
      authority: abstainAuthoritySpy,
    });
    const anonCtx = createMockContext();
    await anonAuth.optional()(anonCtx, async () => {});
    expect(abstainAuthoritySpy).not.toHaveBeenCalled();
    expect(getAuth(anonCtx)?.status).toBe('unauthenticated');
  });

  it('throws synchronously when mandatoryAudit: true is configured without onDecision', () => {
    const provider = mockAuthProvider({ status: 'abstain' });

    expect(() => createAuth({ provider, defaults: { mandatoryAudit: true } })).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTHZ_AUDIT_REQUIRED' })
    );

    const auth = createAuth({ provider });
    expect(() => auth.protect({ mandatoryAudit: true })).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTHZ_AUDIT_REQUIRED' })
    );
    expect(() => auth.optional({ mandatoryAudit: true })).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTHZ_AUDIT_REQUIRED' })
    );
  });

  it('forwards GUARD_DENY_STATUS_KEY and MIDDLEWARE_NAME_KEY, preserves evaluator name, and forbids downgrading defaults.mandatoryAudit', async () => {
    const provider = mockAuthProvider({
      status: 'authenticated',
      auth: createTestAuthContext({ scope: { tenantId: 't-1' } }),
    });
    const sink = vi.fn(() => {
      throw new Error('sink down');
    });
    const auth = createAuth({
      provider,
      defaults: {
        crossTenantDenialMode: '404',
        mandatoryAudit: true,
        onDecision: sink,
      },
    });

    const namedEvaluator = { name: 'admin-only', evaluate: () => true };
    const protectedMw = auth.protect(namedEvaluator);
    expect((protectedMw as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]).toBe(404);
    expect((protectedMw as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe(
      'auth:protect:mock:admin-only'
    );

    const downgradeAttempt = auth.protect({ mandatoryAudit: false, name: 'custom-protect' });
    expect((downgradeAttempt as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe(
      'custom-protect'
    );
    await expect(runMiddleware(downgradeAttempt, createMockContext(), async () => {})).rejects.toMatchObject({
      status: 500,
      code: 'AUTHZ_AUDIT_FAILED',
    });
  });
});
