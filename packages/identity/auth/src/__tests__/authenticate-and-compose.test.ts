import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { isThenable } from '@nextrush/http-codec/thenable';
import { AUTH_CONTEXT_KEY, MIDDLEWARE_NAME_KEY, StageEffects, StageKind, classifyStageEffects, classifyStageKind } from '@nextrush/stage-meta';
import {
  authenticate,
  composeProviders,
  getAuth,
  requireAuth,
  type AuthAuditEvent,
  type AuthProvider,
  type AuthResolution,
  type ImpersonationContext,
} from '../index.js';
import { createTestAuthContext, mockAuthProvider } from '../testing.js';
import { createMockContext, runMiddleware } from './_helpers.js';

describe('authenticate and composeProviders', () => {
  it('advances to the next provider ONLY on abstain', () => {
    const first = mockAuthProvider({ status: 'abstain', reason: 'no bearer header' }, { name: 'bearer' });
    const authCtx = createTestAuthContext({
      provider: 'cookie',
      principal: { id: 'cookie-user', roles: ['user'], permissions: [], claims: {} },
    });
    const second = mockAuthProvider({ status: 'authenticated', auth: authCtx }, { name: 'cookie' });
    const thirdSpy = vi.fn((): AuthResolution => ({ status: 'abstain' }));
    const third: AuthProvider = { name: 'api-key', authenticate: thirdSpy };

    const composed = composeProviders([first, second, third]);
    const result = composed.authenticate(createMockContext());

    expect(isThenable(result)).toBe(false);
    expect(result).toEqual({
      status: 'authenticated',
      auth: expect.objectContaining({ provider: 'cookie' }),
    });
    expect(thirdSpy).not.toHaveBeenCalled();
  });

  it('never falls back from unauthenticated (expired Bearer) to cookie session or anonymous even in optional mode', async () => {
    const expiredBearer = mockAuthProvider(
      {
        status: 'unauthenticated',
        reason: 'Bearer token expired',
        code: 'AUTH_INVALID_CREDENTIALS',
      },
      { name: 'bearer' }
    );
    const cookieSpy = vi.fn(
      (): AuthResolution => ({
        status: 'authenticated',
        auth: createTestAuthContext({ provider: 'cookie' }),
      })
    );
    const cookieSession: AuthProvider = { name: 'cookie', authenticate: cookieSpy };

    const composed = composeProviders([expiredBearer, cookieSession]);
    const ctx = createMockContext({ headers: { authorization: 'Bearer expired.jwt.token' } });
    const next = vi.fn(async () => {});

    const mw = authenticate(composed, { mode: 'optional' });
    await expect(runMiddleware(mw, ctx, next)).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });

    expect(cookieSpy).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    expect(getAuth(ctx)).toBeUndefined();
  });

  it('allows anonymous continuation on abstain in optional mode, rejects with 401 AUTH_REQUIRED in required mode', async () => {
    const abstaining = mockAuthProvider({ status: 'abstain' }, { name: 'none' });

    const optionalCtx = createMockContext();
    const optionalNext = vi.fn(async () => {});
    await authenticate(abstaining, { mode: 'optional' })(optionalCtx, optionalNext);
    expect(optionalNext).toHaveBeenCalledTimes(1);
    expect(getAuth(optionalCtx)).toEqual({
      status: 'unauthenticated',
      authenticated: false,
      provider: 'none',
    });

    const requiredCtx = createMockContext();
    const requiredNext = vi.fn(async () => {});
    await expect(
      runMiddleware(authenticate(abstaining, { mode: 'required' }), requiredCtx, requiredNext)
    ).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_REQUIRED',
    });
    expect(requiredNext).not.toHaveBeenCalled();
  });

  it('routes tenant-aware selectProvider by provider instance or name and fails closed on unknown provider', () => {
    const tenantA = mockAuthProvider(
      { status: 'authenticated', auth: createTestAuthContext({ provider: 'tenant-a' }) },
      { name: 'tenant-a' }
    );
    const tenantB = mockAuthProvider(
      { status: 'authenticated', auth: createTestAuthContext({ provider: 'tenant-b' }) },
      { name: 'tenant-b' }
    );
    const customProvider = mockAuthProvider(
      { status: 'authenticated', auth: createTestAuthContext({ provider: 'custom' }) },
      { name: 'custom' }
    );

    const composed = composeProviders([tenantA, tenantB], {
      selectProvider(ctx) {
        const tenant = ctx.get('x-tenant');
        if (tenant === 'b') return 'tenant-b';
        if (tenant === 'c') return customProvider;
        if (tenant === 'unknown') return 'missing-provider';
        return undefined;
      },
    });

    const resB = composed.authenticate(createMockContext({ headers: { 'x-tenant': 'b' } })) as AuthResolution;
    expect(resB.status).toBe('authenticated');
    if (resB.status === 'authenticated') {
      expect(resB.auth.provider).toBe('tenant-b');
    }

    const resC = composed.authenticate(createMockContext({ headers: { 'x-tenant': 'c' } })) as AuthResolution;
    expect(resC.status).toBe('authenticated');
    if (resC.status === 'authenticated') {
      expect(resC.auth.provider).toBe('custom');
    }

    const resUnknown = composed.authenticate(
      createMockContext({ headers: { 'x-tenant': 'unknown' } })
    ) as AuthResolution;
    expect(resUnknown.status).toBe('unauthenticated');
  });

  it('keeps sync fast-path (non-thenable) when provider and next are synchronous', () => {
    const provider = mockAuthProvider(
      { status: 'authenticated', auth: createTestAuthContext({ provider: 'sync' }) },
      { name: 'sync' }
    );
    const ctx = createMockContext();
    let called = false;
    const mw = authenticate(provider);
    const result = mw(ctx, () => {
      called = true;
      return undefined as unknown as Promise<void>;
    });

    expect(isThenable(result)).toBe(false);
    expect(called).toBe(true);
    expect(requireAuth(ctx).provider).toBe('sync');
  });

  it('handles mixed sync and async providers in composeProviders correctly', async () => {
    const p1 = mockAuthProvider({ status: 'abstain' }, { name: 'sync-abstain' });
    const p2 = mockAuthProvider(
      async () => ({ status: 'abstain' as const }),
      { name: 'async-abstain' }
    );
    const p3 = mockAuthProvider(
      { status: 'authenticated', auth: createTestAuthContext({ provider: 'final' }) },
      { name: 'final' }
    );

    const composed = composeProviders([p1, p2, p3]);
    const res = await composed.authenticate(createMockContext());
    expect(res.status).toBe('authenticated');
  });

  it('tags authenticate middleware with StageKind.GUARD and accurate StageEffects', () => {
    const provider = mockAuthProvider({ status: 'abstain' });
    const required = authenticate(provider, { mode: 'required' });
    const optional = authenticate(provider, { mode: 'optional' });

    expect(classifyStageKind(required)).toBe(StageKind.GUARD);
    expect(classifyStageEffects(required) & StageEffects.PARSES_IDENTITY).not.toBe(0);
    expect(classifyStageEffects(required) & StageEffects.ENFORCES_AUTHN).not.toBe(0);
    expect((required as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe('auth:mock:required');

    expect(classifyStageKind(optional)).toBe(StageKind.GUARD);
    expect(classifyStageEffects(optional) & StageEffects.PARSES_IDENTITY).not.toBe(0);
    expect(classifyStageEffects(optional) & StageEffects.ENFORCES_AUTHN).toBe(0);
    expect((optional as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe('auth:mock:optional');
  });

  it('validates ImpersonationContext inside authenticate() and emits audit deny on expired, invalid, nested, or null impersonation', async () => {
    const now = 1_700_000_000_000;
    const events: AuthAuditEvent[] = [];
    const cases: { name: string; imp: unknown; status: number; code: string }[] = [
      {
        name: 'expired',
        imp: { actorId: 'admin', reason: 'ticket-1', expiresAt: now - 10, allowedActions: ['read'] },
        status: 401,
        code: 'AUTH_IMPERSONATION_EXPIRED',
      },
      {
        name: 'blank-reason',
        imp: { actorId: 'admin', reason: '   ', expiresAt: now + 60_000, allowedActions: ['read'] },
        status: 401,
        code: 'AUTH_IMPERSONATION_INVALID',
      },
      {
        name: 'nested',
        imp: {
          actorId: 'admin',
          reason: 'ticket-1',
          expiresAt: now + 60_000,
          allowedActions: ['read'],
          impersonation: { actorId: 'root' },
        },
        status: 403,
        code: 'AUTH_IMPERSONATION_NESTED',
      },
      {
        name: 'null-own-property',
        imp: null,
        status: 401,
        code: 'AUTH_IMPERSONATION_INVALID',
      },
    ];

    for (const c of cases) {
      events.length = 0;
      const authCtx = createTestAuthContext({
        impersonation: c.imp as ImpersonationContext,
      });
      const provider = mockAuthProvider({ status: 'authenticated', auth: authCtx }, { name: c.name });
      const ctx = createMockContext();
      const next = vi.fn(async () => {});

      await expect(
        runMiddleware(
          authenticate(provider, { clock: () => now, onDecision: (e) => void events.push(e) }),
          ctx,
          next
        )
      ).rejects.toMatchObject({ status: c.status, code: c.code });

      expect(next).not.toHaveBeenCalled();
      expect(Object.getOwnPropertyDescriptor(ctx.state, AUTH_CONTEXT_KEY)).toBeUndefined();
      expect(events).toHaveLength(1);
      expect(events[0]?.decision).toBe('deny');
      expect(events[0]?.reasonCode).toBe(c.code);
      expect(events[0]?.httpStatus).toBe(c.status);
    }
  });

  it('fails closed with 401 when selectProvider returns null or non-provider object', () => {
    const fallback = mockAuthProvider(
      { status: 'authenticated', auth: createTestAuthContext({ provider: 'fallback' }) },
      { name: 'fallback' }
    );
    const composed = composeProviders([fallback], {
      selectProvider(ctx) {
        const mode = ctx.get('x-mode');
        if (mode === 'null') return null as unknown as AuthProvider;
        if (mode === 'bad') return { name: 'broken' } as unknown as AuthProvider;
        if (mode === 'unknown') return 'nope';
        return undefined;
      },
    });

    for (const mode of ['null', 'bad', 'unknown']) {
      const res = composed.authenticate(createMockContext({ headers: { 'x-mode': mode } })) as AuthResolution;
      expect(res.status).toBe('unauthenticated');
      if (res.status === 'unauthenticated') {
        expect(res.statusCode ?? 401).toBe(401);
      }
    }
  });

  it('preserves default actionable fix on 401 when provider omits fix', async () => {
    const provider = mockAuthProvider({ status: 'unauthenticated', reason: 'token expired' });
    await expect(runMiddleware(authenticate(provider), createMockContext(), async () => {})).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
      fix: expect.stringMatching(/\S+/),
    });
  });

  it('throws synchronously when composeProviders receives empty array or mandatoryAudit lacks onDecision', () => {
    expect(() => composeProviders([])).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTH_CONFIG_INVALID' })
    );
    const provider = mockAuthProvider({ status: 'abstain' });
    expect(() => authenticate(provider, { mandatoryAudit: true })).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTHZ_AUDIT_REQUIRED' })
    );
    expect(() => composeProviders([{} as unknown as AuthProvider])).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTH_CONFIG_INVALID' })
    );
    expect(() => authenticate({} as unknown as AuthProvider)).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTH_CONFIG_INVALID' })
    );
  });

  it('handles async selectProvider, attaches missing provider names, wraps sync/async throws, and awaits async audit hooks', async () => {
    const emptyNameAuth = createTestAuthContext({ provider: '' });
    const p1: AuthProvider = {
      name: 'first',
      authenticate: async () => ({ status: 'authenticated', auth: emptyNameAuth }),
    };
    const p2: AuthProvider = {
      name: 'second',
      authenticate: () => ({ status: 'abstain' }),
    };

    const composed = composeProviders([p1, p2], {
      selectProvider: () => 'first',
    });
    const selectedRes = await composed.authenticate(createMockContext());
    expect(selectedRes).toMatchObject({
      status: 'authenticated',
      auth: { provider: 'first' },
    });

    const abstainAll = composeProviders([p2]).authenticate(createMockContext()) as AuthResolution;
    expect(abstainAll).toEqual({
      status: 'abstain',
      reason: 'No authentication provider claimed the request',
    });

    const events: string[] = [];
    const syncThrower: AuthProvider = {
      name: 'sync-boom',
      authenticate() {
        throw new Error('boom');
      },
    };
    await expect(
      runMiddleware(
        authenticate(syncThrower, {
          onDecision: async (e) => {
            await new Promise((r) => setTimeout(r, 5));
            events.push(`${e.decision}:${e.reasonCode}`);
          },
        }),
        createMockContext(),
        async () => {}
      )
    ).rejects.toMatchObject({ status: 500, code: 'AUTH_PROVIDER_FAILED' });
    expect(events).toEqual(['error:AUTH_PROVIDER_FAILED']);

    const asyncThrower: AuthProvider = {
      name: 'async-boom',
      async authenticate() {
        throw new Error('async boom');
      },
    };
    await expect(
      runMiddleware(authenticate(asyncThrower), createMockContext(), async () => {})
    ).rejects.toMatchObject({ status: 500, code: 'AUTH_PROVIDER_FAILED' });

    const optionalWithReason: AuthProvider = {
      name: 'opt-r',
      authenticate: () => ({ status: 'abstain', reason: 'missing token' }),
    };
    const optCtx = createMockContext();
    await authenticate(optionalWithReason, { mode: 'optional' })(optCtx, async () => {});
    expect(getAuth(optCtx)).toEqual({
      status: 'unauthenticated',
      authenticated: false,
      reason: 'missing token',
      provider: 'opt-r',
    });
  });

  it('property: first non-abstain provider always decides composeProviders outcome', async () => {
    const outcomeArb = fc.constantFrom<'authenticated' | 'unauthenticated' | 'abstain'>(
      'authenticated',
      'unauthenticated',
      'abstain'
    );

    await fc.assert(
      fc.property(fc.array(outcomeArb, { minLength: 1, maxLength: 8 }), (outcomes) => {
        const calls: number[] = [];
        const providers: AuthProvider[] = outcomes.map((outcome, index) => ({
          name: `p-${String(index)}`,
          authenticate(): AuthResolution {
            calls.push(index);
            if (outcome === 'authenticated') {
              return { status: 'authenticated', auth: createTestAuthContext({ provider: `p-${String(index)}` }) };
            }
            if (outcome === 'unauthenticated') {
              return { status: 'unauthenticated', reason: `denied-${String(index)}` };
            }
            return { status: 'abstain' };
          },
        }));

        const res = composeProviders(providers).authenticate(createMockContext()) as AuthResolution;
        const firstDecisive = outcomes.findIndex((o) => o !== 'abstain');
        if (firstDecisive === -1) {
          expect(res.status).toBe('abstain');
          expect(calls.length).toBe(outcomes.length);
        } else {
          expect(res.status).toBe(outcomes[firstDecisive]);
          expect(calls).toEqual(Array.from({ length: firstDecisive + 1 }, (_, i) => i));
        }
      }),
      { seed: 20260402, numRuns: 100 }
    );
  });
});
