import { createHmac } from 'node:crypto';
import * as fc from 'fast-check';
import { ForbiddenError, InternalServerError, NotFoundError, UnauthorizedError } from '@nextrush/errors';
import { classifyStageEffects, GUARD_DENY_STATUS_KEY, StageEffects } from '@nextrush/stage-meta';
import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import {
  authenticate,
  authorize,
  createAuth,
  getAuth,
  normalizeScope,
  okAuth,
  requirePermission,
  requireRole,
  requireScope,
  resolveAuthority,
  setAuth,
  type AuthAuditEvent,
} from '../index.js';
import { createClassAuthGuard } from '../class.js';
import { verifyWebhook } from '../webhook.js';
import { createTestAuthContext, mockAuthorityResolver, mockAuthProvider } from '../testing.js';
import { catchMiddlewareError, createMockContext, runMiddleware } from './_helpers.js';

const encoder = new TextEncoder();

function signWebhook(secret: string, timestamp: number, rawBody: Uint8Array): string {
  const payload = `${String(timestamp)}.${new TextDecoder().decode(rawBody)}`;
  return createHmac('sha256', secret).update(payload).digest('hex');
}

function createWebhookCtx(
  rawBody: Uint8Array,
  headers: Record<string, string>,
  options: { consumed?: boolean; ctxRawBody?: Uint8Array } = {}
): Context {
  const consumed = options.consumed === true;
  const ctx = createMockContext({ headers });
  Object.defineProperty(ctx, 'bodySource', {
    value: {
      consumed,
      async buffer() {
        if (consumed) throw new Error('already consumed');
        return rawBody;
      },
      async text() {
        return new TextDecoder().decode(rawBody);
      },
      async json() {
        return JSON.parse(new TextDecoder().decode(rawBody)) as unknown;
      },
    },
    configurable: true,
  });
  if (options.ctxRawBody !== undefined) {
    Object.defineProperty(ctx, 'rawBody', {
      value: options.ctxRawBody,
      configurable: true,
    });
  }
  return ctx;
}

describe('auth.optional() effects and composable stacked auth.protect()', () => {
  it('tags auth.optional() with PARSES_IDENTITY only (never ENFORCES_AUTHZ) even when authority is configured', () => {
    const provider = mockAuthProvider({ status: 'abstain' }, { name: 'session' });
    const authority = mockAuthorityResolver(() => ({
      status: 'active',
      scope: { tenantId: 't-1' },
      roles: ['teacher'],
      permissions: ['grades:read'],
    }));
    const auth = createAuth({ provider, authority });

    const optionalMw = auth.optional();
    expect(classifyStageEffects(optionalMw)).toBe(StageEffects.PARSES_IDENTITY);
    expect(classifyStageEffects(optionalMw) & StageEffects.ENFORCES_AUTHZ).toBe(0);
  });

  it('composes auth.optional() -> auth.protect(eval) without AUTH_STATE_MUTATION or duplicate provider calls', async () => {
    const authenticateSpy = vi.fn((ctx: Context) => {
      const token = ctx.get('x-user');
      if (!token) return { status: 'abstain' as const };
      return okAuth({
        id: token,
        roles: token === 'teacher' ? ['teacher'] : ['student'],
        permissions: ['grades:read'],
      });
    });
    const authoritySpy = vi.fn(({ auth }: { auth: { principal: { id: string } } }) => ({
      status: 'active' as const,
      scope: { tenantId: 'school-1' },
      roles: auth.principal.id === 'teacher' ? ['teacher'] : ['student'],
      permissions: auth.principal.id === 'teacher' ? ['grades:write'] : ['grades:read'],
    }));

    const auth = createAuth({
      provider: { name: 'session', authenticate: authenticateSpy },
      authority: authoritySpy,
    });
    const optionalMw = auth.optional();
    const protectMw = auth.protect(requirePermission('grades:write'));

    const anonCtx = createMockContext();
    const anonErr = await catchMiddlewareError(optionalMw, anonCtx, () =>
      protectMw(anonCtx, async () => {}) as Promise<void>
    );
    expect(anonErr).toBeInstanceOf(UnauthorizedError);
    expect((anonErr as { code?: string }).code).toBe('AUTH_REQUIRED');
    expect(authenticateSpy).toHaveBeenCalledTimes(1);

    authenticateSpy.mockClear();
    authoritySpy.mockClear();
    const studentCtx = createMockContext({ headers: { 'x-user': 'student' } });
    const studentErr = await catchMiddlewareError(optionalMw, studentCtx, () =>
      protectMw(studentCtx, async () => {}) as Promise<void>
    );
    expect(studentErr).toBeInstanceOf(ForbiddenError);
    expect((studentErr as { code?: string }).code).toBe('AUTHZ_DENIED');
    expect(authenticateSpy).toHaveBeenCalledTimes(1);
    expect(authoritySpy).toHaveBeenCalledTimes(1);

    authenticateSpy.mockClear();
    authoritySpy.mockClear();
    const teacherCtx = createMockContext({ headers: { 'x-user': 'teacher' } });
    let reached = false;
    await runMiddleware(optionalMw, teacherCtx, () =>
      runMiddleware(protectMw, teacherCtx, async () => {
        reached = true;
      })
    );
    expect(reached).toBe(true);
    expect(authenticateSpy).toHaveBeenCalledTimes(1);
    expect(authoritySpy).toHaveBeenCalledTimes(1);
  });

  it('stacks router auth.protect() -> route auth.protect(eval), cross-provider step-up, and keeps raw setAuth() tamper-proof', async () => {
    const primarySpy = vi.fn(() => okAuth({ id: 'u1', roles: ['admin'], permissions: ['users:read'] }));
    const mfaSpy = vi.fn(() => okAuth({ id: 'u1', roles: ['admin'], permissions: ['users:delete'] }));

    const primary = createAuth({ provider: { name: 'session', authenticate: primarySpy } });
    const mfa = createAuth({ provider: { name: 'mfa', authenticate: mfaSpy } });

    const ctxSame = createMockContext();
    let sameOk = false;
    await runMiddleware(primary.protect(), ctxSame, () =>
      runMiddleware(primary.protect(requireRole('admin')), ctxSame, async () => {
        sameOk = true;
      })
    );
    expect(sameOk).toBe(true);
    expect(primarySpy).toHaveBeenCalledTimes(1);

    primarySpy.mockClear();
    const ctxStepUp = createMockContext();
    let stepUpProvider = '';
    await runMiddleware(primary.protect(), ctxStepUp, () =>
      runMiddleware(mfa.protect({ reauthenticate: true }), ctxStepUp, async () => {
        const current = getAuth(ctxStepUp);
        stepUpProvider = current?.status === 'authenticated' ? current.provider : '';
      })
    );
    expect(primarySpy).toHaveBeenCalledTimes(1);
    expect(mfaSpy).toHaveBeenCalledTimes(1);
    expect(stepUpProvider).toBe('mfa');

    const ctxTamper = createMockContext();
    setAuth(ctxTamper, createTestAuthContext({ principal: { id: 'legit', roles: [], permissions: [], claims: {} } }));
    expect(() =>
      setAuth(ctxTamper, createTestAuthContext({ principal: { id: 'spoof', roles: [], permissions: [], claims: {} } }))
    ).toThrow(InternalServerError);
    try {
      setAuth(ctxTamper, createTestAuthContext({ principal: { id: 'spoof', roles: [], permissions: [], claims: {} } }));
    } catch (err) {
      expect((err as { code?: string }).code).toBe('AUTH_STATE_MUTATION_ERROR');
    }

    const classGuardOuter = createClassAuthGuard(primary);
    const classGuardInner = createClassAuthGuard(primary, requireRole('admin'));
    const ctxClass = createMockContext();
    expect(await classGuardOuter(ctxClass as never)).toBe(true);
    expect(await classGuardInner(ctxClass as never)).toBe(true);
    expect(primarySpy).toHaveBeenCalledTimes(2);
  });
});

describe('resolveAuthority crossTenantDenialMode 404 masking parity', () => {
  it('returns byte-identical 404 wire errors for not_member, inactive, and tenantId mismatch while auditing true reasonCode', async () => {
    const events: AuthAuditEvent[] = [];
    const provider = mockAuthProvider({
      status: 'authenticated',
      auth: createTestAuthContext({
        principal: { id: 'u1', roles: [], permissions: [], claims: {} },
        scope: { tenantId: 't-a' },
      }),
    });

    const authNotMember = createAuth({
      provider,
      authority: () => ({ status: 'not_member' as const }),
      defaults: { crossTenantDenialMode: '404', onDecision: (e) => void events.push(e) },
    });
    const authInactive = createAuth({
      provider,
      authority: () => ({ status: 'inactive' as const }),
      defaults: { crossTenantDenialMode: '404', onDecision: (e) => void events.push(e) },
    });
    const authMismatch = createAuth({
      provider,
      authority: () => ({
        status: 'active' as const,
        scope: { tenantId: 't-canonical' },
        roles: ['member'],
        permissions: [],
      }),
      defaults: {
        crossTenantDenialMode: '404',
        extractRequestedScope: () => ({ tenantId: 't-victim' }),
        onDecision: (e) => void events.push(e),
      },
    });

    const mw1 = authNotMember.protect();
    expect((mw1 as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]).toBe(404);
    const e1 = (await catchMiddlewareError(mw1, createMockContext(), async () => {})) as NotFoundError;
    const e2 = (await catchMiddlewareError(authInactive.protect(), createMockContext(), async () => {})) as NotFoundError;
    const e3 = (await catchMiddlewareError(authMismatch.protect(), createMockContext(), async () => {})) as NotFoundError;

    for (const err of [e1, e2, e3]) {
      expect(err).toBeInstanceOf(NotFoundError);
      expect(err.status).toBe(404);
      expect(err.code).toBe('NOT_FOUND');
      expect(err.message).toBe('Not Found');
      expect(err.details).toBeUndefined();
    }
    expect(events.filter((e) => e.stage === 'authority' && e.decision === 'deny')).toHaveLength(3);
    expect(
      events
        .filter((e) => e.stage === 'authority' && e.decision === 'deny')
        .every((e) => e.httpStatus === 404 && e.crossTenant === true)
    ).toBe(true);
  });
});

describe('strict scope validation and fail-closed requireScope()', () => {
  it('rejects empty, whitespace, proto keys, inherited keys, and empty-target requireScope()', async () => {
    const authCtx = createTestAuthContext({ scope: { tenantId: 't-1', path: [{ kind: 'org', id: 'o-1' }] } });
    const ctx = createMockContext();
    const signal = new AbortController().signal;

    const badScopes: readonly unknown[] = [
      undefined,
      null,
      {},
      { tenantId: undefined },
      { tenantId: '' },
      { tenantId: '   ' },
      { tenantId: '__proto__' },
      { orgId: 'constructor' },
      { branchId: 'prototype' },
      Object.assign(Object.create({ tenantId: 't-1' }) as object, {}),
    ];

    for (const bad of badScopes) {
      const decision = requireScope(() => bad as never).evaluate(ctx, authCtx, signal);
      expect(decision).toMatchObject({
        allow: false,
        reasonCode: 'AUTHZ_SCOPE_DENIED',
      });
    }

    expect(() => normalizeScope({ tenantId: '' })).toThrow(ForbiddenError);
    expect(() => normalizeScope({ tenantId: '   ' })).toThrow(ForbiddenError);
    expect(() => normalizeScope({ tenantId: '__proto__' })).toThrow(ForbiddenError);
    expect(() => normalizeScope({ tenantId: 't-1', orgId: 'constructor' } as unknown as Parameters<typeof normalizeScope>[0])).toThrow(ForbiddenError);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const validDecision = requireScope({ tenantId: 't-1', path: [{ kind: 'org', id: 'o-1' }] }).evaluate(ctx, authCtx, signal);
    expect(validDecision).toBe(true);
  });

  it('property: arbitrary forbidden, blank, or non-string tenantId values never pass normalizeScope or requireScope', async () => {
    const badArb = fc.oneof(
      fc.constant(''),
      fc.constant(' '),
      fc.constant('\t\n '),
      fc.constant('__proto__'),
      fc.constant('constructor'),
      fc.constant('prototype'),
      fc.constant(undefined),
      fc.constant(null),
      fc.integer()
    );

    const authCtx = createTestAuthContext({ scope: { tenantId: 't-safe' } });
    const ctx = createMockContext();
    const signal = new AbortController().signal;

    await fc.assert(
      fc.property(badArb, (badValue) => {
        expect(() => normalizeScope({ tenantId: badValue as string })).toThrow(ForbiddenError);
        const decision = requireScope(() => ({ tenantId: badValue as string })).evaluate(
          ctx,
          authCtx,
          signal
        );
        expect(decision).toMatchObject({ allow: false, reasonCode: 'AUTHZ_SCOPE_DENIED' });
      }),
      { numRuns: 100 }
    );
  });
});

describe('auditHashSalt minimum entropy enforcement', () => {
  it('throws AUTH_CONFIG_INVALID at boot for empty, whitespace, or short auditHashSalt across auth builders', () => {
    const provider = mockAuthProvider({ status: 'abstain' });
    const resolver = () => ({ status: 'not_member' as const });
    const evaluator = () => true;

    for (const badSalt of ['', '   ', 'short', '0123456789abcde']) {
      for (const build of [
        () => createAuth({ provider, defaults: { auditHashSalt: badSalt } }),
        () => authenticate(provider, { auditHashSalt: badSalt }),
        () => resolveAuthority(resolver, { auditHashSalt: badSalt }),
        () => authorize(evaluator, { auditHashSalt: badSalt }),
      ]) {
        let caught: unknown;
        try {
          build();
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeDefined();
        expect((caught as { code?: string }).code).toBe('AUTH_CONFIG_INVALID');
      }
    }

    const ok = createAuth({ provider, defaults: { auditHashSalt: '0123456789abcdef' } });
    expect(typeof ok.protect).toBe('function');
  });
});

describe('request abort short-circuit across async auth stages', () => {
  it('prevents downstream handler execution when ctx.signal aborts during authenticate or resolveAuthority', async () => {
    const ac1 = new AbortController();
    let handlerCalls1 = 0;
    const authn = authenticate(
      mockAuthProvider(async () => {
        await Promise.resolve();
        ac1.abort(new Error('client disconnected'));
        return okAuth({ id: 'u1' });
      })
    );
    const ctx1 = createMockContext({ signal: ac1.signal });
    const err1 = await catchMiddlewareError(authn, ctx1, async () => {
      handlerCalls1 += 1;
    });
    expect(err1).toBeInstanceOf(Error);
    expect(handlerCalls1).toBe(0);

    const ac2 = new AbortController();
    let handlerCalls2 = 0;
    const authority = resolveAuthority(async () => {
      await Promise.resolve();
      ac2.abort(new Error('client disconnected'));
      return { status: 'active', scope: { tenantId: 't-1' }, roles: [], permissions: [] };
    });
    const ctx2 = createMockContext({ signal: ac2.signal });
    setAuth(ctx2, createTestAuthContext({ principal: { id: 'u1', roles: [], permissions: [], claims: {} } }));
    const err2 = await catchMiddlewareError(authority, ctx2, async () => {
      handlerCalls2 += 1;
    });
    expect(err2).toBeInstanceOf(Error);
    expect(handlerCalls2).toBe(0);
  });
});

describe('verifyWebhook coexistence with global bodyParser({ rawBody: true })', () => {
  it('verifies ctx.rawBody when bodySource is consumed, rejects tampered bytes, and fails closed without rawBody', async () => {
    const nowSec = 1_700_000_000;
    const rawBody = encoder.encode('{"event":"invoice.paid"}');
    const sig = signWebhook('whsec_test', nowSec, rawBody);
    const mw = verifyWebhook({
      provider: 'stripe',
      secrets: ['whsec_test'],
      clock: () => nowSec * 1000,
    });

    const headers = {
      'x-webhook-timestamp': String(nowSec),
      'x-webhook-signature': sig,
    };

    let verified = false;
    await runMiddleware(mw, createWebhookCtx(rawBody, headers, { consumed: true, ctxRawBody: rawBody }), async () => {
      verified = true;
    });
    expect(verified).toBe(true);

    const tampered = encoder.encode('{"event":"invoice.refunded"}');
    const tamperedErr = await catchMiddlewareError(
      mw,
      createWebhookCtx(rawBody, headers, { consumed: true, ctxRawBody: tampered }),
      async () => {}
    );
    expect(tamperedErr).toBeInstanceOf(UnauthorizedError);
    expect((tamperedErr as { code?: string }).code).toBe('AUTH_WEBHOOK_SIGNATURE_INVALID');

    const missingRawErr = await catchMiddlewareError(
      mw,
      createWebhookCtx(rawBody, headers, { consumed: true }),
      async () => {}
    );
    expect(missingRawErr).toBeInstanceOf(InternalServerError);
    expect((missingRawErr as { code?: string }).code).toBe('AUTH_WEBHOOK_BODY_CONSUMED');
  });
});
