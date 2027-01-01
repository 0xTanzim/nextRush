import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  BadGatewayError,
  ConflictError,
  ForbiddenError,
  GatewayTimeoutError,
  HttpError,
  InternalServerError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
} from '@nextrush/errors';
import {
  GUARD_DENY_STATUS_KEY,
  MIDDLEWARE_NAME_KEY,
  WEBHOOK_CONTEXT_KEY as STAGE_META_WEBHOOK_CONTEXT_KEY,
} from '@nextrush/stage-meta';
import type { Context } from '@nextrush/types';
import {
  abstain,
  authenticate,
  AuthError,
  authAuthorityFailedError,
  authConfigError,
  authImpersonationExpiredError,
  authImpersonationForbiddenError,
  authImpersonationInvalidError,
  authImpersonationNestedError,
  authInvalidCredentialsError,
  authMaskedNotFoundError,
  authProviderFailedError,
  authRequiredError,
  authScopeDeniedError,
  authStateMutationError,
  authzAuditFailedError,
  authzAuditRequiredError,
  authzConstraintInvalidError,
  authzDeniedError,
  authzEvaluationFailedError,
  authzEvaluatorTimeoutError,
  authorize,
  createAuth,
  freezeStringList,
  getAuth,
  isAuthenticated,
  isAuthError,
  normalizeAuthContext,
  normalizePrincipal,
  normalizeScope,
  okAuth,
  requireAuth,
  requirePermission,
  requireRole,
  resolveAuthority,
  setAuth,
  unauthenticated,
  type AuthAuditEvent,
  type AuthContext,
  type AuthenticatedAuth,
  type PolicyEvaluator,
} from '../index.js';
import { afterAudit, buildAuditEvent, emitAudit } from '../audit.js';
import { createAuthClsStore } from '../cls.js';
import { createMemoryReplayStore, createTestAuthContext, mockAuthProvider, mockAuthorityResolver } from '../testing.js';
import { requireWebhookContext, verifyWebhook, WEBHOOK_CONTEXT_KEY } from '../webhook.js';
import { catchMiddlewareError, createMockContext, runMiddleware } from './_helpers.js';

const encoder = new TextEncoder();

async function signWebhook(secret: string, timestamp: number, rawBody: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const prefix = encoder.encode(`${String(timestamp)}.`);
  const payload = new Uint8Array(prefix.byteLength + rawBody.byteLength);
  payload.set(prefix, 0);
  payload.set(rawBody, prefix.byteLength);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, payload));
  let hex = '';
  for (let i = 0; i < sig.byteLength; i++) {
    hex += (sig[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}

function createWebhookCtx(rawBody: Uint8Array, headers: Record<string, string>, consumed = false): Context {
  const ctx = createMockContext({ method: 'POST', path: '/wh', headers });
  Object.defineProperty(ctx, 'bodySource', {
    value: {
      consumed,
      contentLength: rawBody.byteLength,
      contentType: 'application/json',
      async buffer() {
        return rawBody;
      },
      async text() {
        return new TextDecoder().decode(rawBody);
      },
      async json() {
        return JSON.parse(new TextDecoder().decode(rawBody));
      },
      stream() {
        throw new Error('unused');
      },
    },
  });
  return ctx;
}

describe('canonical WEBHOOK_CONTEXT_KEY', () => {
  it('re-exports the exact Symbol.for key from @nextrush/stage-meta', () => {
    expect(WEBHOOK_CONTEXT_KEY).toBe(STAGE_META_WEBHOOK_CONTEXT_KEY);
    expect(WEBHOOK_CONTEXT_KEY).toBe(Symbol.for('nextrush.auth.webhookContext'));
  });
});

describe('canonical @nextrush/errors hierarchy and isAuthError', () => {
  it('maps every auth error factory to its canonical HttpError subclass', () => {
    expect(new AuthError('custom', { status: 401 })).toBeInstanceOf(HttpError);

    expect(authRequiredError()).toBeInstanceOf(UnauthorizedError);
    expect(authInvalidCredentialsError()).toBeInstanceOf(UnauthorizedError);
    expect(authImpersonationExpiredError()).toBeInstanceOf(UnauthorizedError);
    expect(authImpersonationInvalidError()).toBeInstanceOf(UnauthorizedError);

    expect(authzDeniedError()).toBeInstanceOf(ForbiddenError);
    expect(authScopeDeniedError()).toBeInstanceOf(ForbiddenError);
    expect(authzConstraintInvalidError()).toBeInstanceOf(ForbiddenError);
    expect(authImpersonationNestedError()).toBeInstanceOf(ForbiddenError);
    expect(authImpersonationForbiddenError()).toBeInstanceOf(ForbiddenError);

    const masked = authMaskedNotFoundError();
    expect(masked).toBeInstanceOf(NotFoundError);
    expect(masked).toMatchObject({ status: 404, code: 'NOT_FOUND', message: 'Not Found', expose: true });
    expect(masked.fix).toBeUndefined();

    const timeout = authzEvaluatorTimeoutError(50);
    expect(timeout).toBeInstanceOf(ServiceUnavailableError);
    expect(timeout).toMatchObject({ status: 503, code: 'AUTHZ_EVALUATOR_TIMEOUT', retryable: true });

    expect(authStateMutationError()).toBeInstanceOf(InternalServerError);
    expect(authProviderFailedError()).toBeInstanceOf(InternalServerError);
    expect(authAuthorityFailedError()).toBeInstanceOf(InternalServerError);
    expect(authzEvaluationFailedError()).toBeInstanceOf(InternalServerError);
    expect(authzAuditFailedError()).toBeInstanceOf(InternalServerError);
    expect(authConfigError('bad')).toBeInstanceOf(InternalServerError);
    expect(authzAuditRequiredError()).toBeInstanceOf(InternalServerError);
  });

  it('respects options.status overrides when selecting the canonical HttpError subclass', () => {
    expect(authInvalidCredentialsError('forbidden', { status: 403 })).toBeInstanceOf(ForbiddenError);
    expect(authInvalidCredentialsError('conflict', { status: 409 })).toBeInstanceOf(ConflictError);
    expect(authInvalidCredentialsError('unavailable', { status: 503 })).toBeInstanceOf(ServiceUnavailableError);
    expect(authInvalidCredentialsError('boom', { status: 500 })).toBeInstanceOf(InternalServerError);

    expect(authzDeniedError('unauth', { status: 401 })).toBeInstanceOf(UnauthorizedError);
    expect(authScopeDeniedError('unavailable', { status: 503 })).toBeInstanceOf(ServiceUnavailableError);

    const provider503 = authProviderFailedError('idp down', { status: 503 });
    expect(provider503).toBeInstanceOf(ServiceUnavailableError);
    expect(provider503.retryable).toBe(true);
    expect(provider503.status).toBe(503);

    const provider502 = authProviderFailedError('bad gw', { status: 502 });
    expect(provider502).toBeInstanceOf(BadGatewayError);
    expect(provider502.status).toBe(502);

    const provider504 = authProviderFailedError('gw timeout', { status: 504 });
    expect(provider504).toBeInstanceOf(GatewayTimeoutError);
    expect(provider504.status).toBe(504);

    const provider501 = authProviderFailedError('not impl', { status: 501 });
    expect(provider501).toBeInstanceOf(HttpError);
    expect(provider501.status).toBe(501);
  });

  it('classifies auth errors accurately with isAuthError()', () => {
    expect(isAuthError(new AuthError('x'))).toBe(true);
    expect(isAuthError(authRequiredError())).toBe(true);
    expect(isAuthError(authzDeniedError())).toBe(true);
    expect(isAuthError(authInvalidCredentialsError('revoked', { code: 'TOKEN_REVOKED' }))).toBe(true);
    expect(isAuthError(new ForbiddenError('custom', { code: 'AUTHZ_CUSTOM' }))).toBe(true);
    expect(isAuthError(new UnauthorizedError('custom', { code: 'AUTH_CUSTOM' }))).toBe(true);

    expect(isAuthError(authMaskedNotFoundError())).toBe(false);
    expect(isAuthError(new ForbiddenError('generic'))).toBe(false);
    expect(isAuthError(new Error('plain'))).toBe(false);
    expect(isAuthError(null)).toBe(false);
    expect(isAuthError('AUTH_REQUIRED')).toBe(false);
  });

  it('uses canonical HttpError subclasses for webhook and CLS errors', async () => {
    const authCls = createAuthClsStore();
    let clsErr: unknown;
    try {
      authCls.require();
    } catch (err) {
      clsErr = err;
    }
    expect(clsErr).toBeInstanceOf(InternalServerError);
    expect(isAuthError(clsErr)).toBe(true);

    let whReqErr: unknown;
    try {
      requireWebhookContext(createMockContext());
    } catch (err) {
      whReqErr = err;
    }
    expect(whReqErr).toBeInstanceOf(UnauthorizedError);
    expect(isAuthError(whReqErr)).toBe(true);

    const nowSec = 1_700_000_000;
    const rawBody = encoder.encode('{"ok":true}');
    const sig = await signWebhook('secret', nowSec, rawBody);
    const mw = verifyWebhook({
      provider: 'stripe',
      secrets: ['secret'],
      replayStore: createMemoryReplayStore({ clock: () => nowSec * 1000 }),
      clock: () => nowSec * 1000,
    });
    const makeCtx = () =>
      createWebhookCtx(rawBody, {
        'x-webhook-timestamp': String(nowSec),
        'x-webhook-signature': sig,
        'x-webhook-delivery-id': 'evt_replay_test',
      });
    await runMiddleware(mw, makeCtx(), async () => {});
    const replayErr = await catchMiddlewareError(mw, makeCtx(), async () => {});
    expect(replayErr).toBeInstanceOf(ConflictError);
    expect(isAuthError(replayErr)).toBe(true);

    const consumedErr = await catchMiddlewareError(
      mw,
      createWebhookCtx(
        rawBody,
        {
          'x-webhook-timestamp': String(nowSec),
          'x-webhook-signature': sig,
          'x-webhook-delivery-id': 'evt_consumed',
        },
        true
      ),
      async () => {}
    );
    expect(consumedErr).toBeInstanceOf(InternalServerError);
    expect(isAuthError(consumedErr)).toBe(true);
  });

  it('preserves canonical HttpError subclasses thrown by providers/resolvers instead of re-wrapping into 500', async () => {
    const customProvider = mockAuthProvider(() => {
      throw authInvalidCredentialsError('revoked token');
    });
    const provErr = await catchMiddlewareError(authenticate(customProvider), createMockContext(), async () => {});
    expect(provErr).toBeInstanceOf(UnauthorizedError);
    expect((provErr as HttpError).code).toBe('AUTH_INVALID_CREDENTIALS');

    const customResolver = mockAuthorityResolver(() => {
      throw authScopeDeniedError('tenant frozen');
    });
    const ctx = createMockContext();
    setAuth(ctx, createTestAuthContext());
    const authzErr = await catchMiddlewareError(resolveAuthority(customResolver), ctx, async () => {});
    expect(authzErr).toBeInstanceOf(ForbiddenError);
    expect((authzErr as HttpError).code).toBe('AUTHZ_SCOPE_DENIED');

    // Masked 404 and custom-code canonical auth errors thrown/rejected by providers or resolvers must not re-wrap to 500
    const sync404ProvErr = await catchMiddlewareError(
      authenticate(mockAuthProvider(() => { throw authMaskedNotFoundError(); })),
      createMockContext(),
      async () => {}
    );
    expect(sync404ProvErr).toBeInstanceOf(NotFoundError);
    expect((sync404ProvErr as HttpError).status).toBe(404);
    expect((sync404ProvErr as HttpError).code).toBe('NOT_FOUND');

    const async404ProvErr = await catchMiddlewareError(
      authenticate(mockAuthProvider(async () => { throw authMaskedNotFoundError(); })),
      createMockContext(),
      async () => {}
    );
    expect(async404ProvErr).toBeInstanceOf(NotFoundError);
    expect((async404ProvErr as HttpError).status).toBe(404);

    const customCodeProvErr = await catchMiddlewareError(
      authenticate(mockAuthProvider(() => { throw authInvalidCredentialsError('revoked', { code: 'TOKEN_REVOKED' }); })),
      createMockContext(),
      async () => {}
    );
    expect(customCodeProvErr).toBeInstanceOf(UnauthorizedError);
    expect((customCodeProvErr as HttpError).code).toBe('TOKEN_REVOKED');

    const ctxAuth1 = createMockContext();
    setAuth(ctxAuth1, createTestAuthContext());
    const sync404ResErr = await catchMiddlewareError(
      resolveAuthority(mockAuthorityResolver(() => { throw authMaskedNotFoundError(); })),
      ctxAuth1,
      async () => {}
    );
    expect(sync404ResErr).toBeInstanceOf(NotFoundError);
    expect((sync404ResErr as HttpError).status).toBe(404);

    const ctxAuth2 = createMockContext();
    setAuth(ctxAuth2, createTestAuthContext());
    const async404ResErr = await catchMiddlewareError(
      resolveAuthority(mockAuthorityResolver(async () => { throw authMaskedNotFoundError(); })),
      ctxAuth2,
      async () => {}
    );
    expect(async404ResErr).toBeInstanceOf(NotFoundError);
    expect((async404ResErr as HttpError).status).toBe(404);
  });
});

describe('unified audit, durationMs, requestId, and collision-free sync pseudonymization', () => {
  it('supports shared afterAudit for sync and async audit results', async () => {
    expect(afterAudit(undefined, () => undefined)).toBeUndefined();
    let asyncRan = false;
    await afterAudit(Promise.resolve(), () => {
      asyncRan = true;
    });
    expect(asyncRan).toBe(true);
  });

  it('populates durationMs and requestId across authenticate, authority, and authorize stages', async () => {
    let tick = 1000;
    const clock = () => {
      tick += 5;
      return tick;
    };
    const events: AuthAuditEvent[] = [];
    const onDecision = (e: AuthAuditEvent) => {
      events.push(e);
    };

    const ctx = createMockContext({ headers: { 'x-request-id': 'req-hdr-1' } });
    const provider = mockAuthProvider({ status: 'authenticated', auth: createTestAuthContext() });
    const resolver = mockAuthorityResolver({
      status: 'active',
      scope: { tenantId: 'tenant-1' },
      roles: ['member'],
      permissions: ['read'],
    });

    await authenticate(provider, { clock, onDecision })(ctx, async () => {
      await resolveAuthority(resolver, { clock, onDecision })(ctx, async () => {
        await authorize(() => true, { clock, onDecision })(ctx, async () => {});
      });
    });

    expect(events).toHaveLength(3);
    for (const ev of events) {
      expect(ev.requestId).toBe('req-hdr-1');
      expect(typeof ev.durationMs).toBe('number');
      expect(ev.durationMs!).toBeGreaterThanOrEqual(0);
    }

    const directEvents: AuthAuditEvent[] = [];
    const directCtx = createMockContext({ headers: { 'x-request-id': 'req-hdr-ignored' } });
    (directCtx as unknown as { requestId: string }).requestId = 'req-direct-99';
    await authenticate(provider, {
      minimizeAuditIdentifiers: true,
      onDecision: (e) => void directEvents.push(e),
    })(directCtx, async () => {});
    expect(directEvents[0]?.requestId).toBe('req-direct-99');
    expect(directEvents[0]?.principalId).toBe('[REDACTED]');

    // Prefers canonical ctx.state.requestId (from @nextrush/request-id) over spoofed CRLF header
    const stateEvents: AuthAuditEvent[] = [];
    const stateCtx = createMockContext({ headers: { 'x-request-id': 'spoofed\r\ninjected' } });
    stateCtx.state.requestId = 'srv-minted-id-1';
    await authenticate(provider, { onDecision: (e) => void stateEvents.push(e) })(stateCtx, async () => {});
    expect(stateEvents[0]?.requestId).toBe('srv-minted-id-1');

    // Reads ctx.state.requestId even when no x-request-id header exists
    const stateOnlyEvents: AuthAuditEvent[] = [];
    const stateOnlyCtx = createMockContext();
    stateOnlyCtx.state.requestId = 'srv-only-id-2';
    await authenticate(provider, { onDecision: (e) => void stateOnlyEvents.push(e) })(stateOnlyCtx, async () => {});
    expect(stateOnlyEvents[0]?.requestId).toBe('srv-only-id-2');

    // Rejects CRLF/NUL/overlong (>128) x-request-id headers (prevents audit log injection)
    const crlfEvents: AuthAuditEvent[] = [];
    const crlfCtx = createMockContext({ headers: { 'x-request-id': 'bad\r\ninjected' } });
    await authenticate(provider, { onDecision: (e) => void crlfEvents.push(e) })(crlfCtx, async () => {});
    expect(crlfEvents[0]?.requestId).toBeUndefined();

    const longEvents: AuthAuditEvent[] = [];
    const longCtx = createMockContext({ headers: { 'x-request-id': 'a'.repeat(129) } });
    await authenticate(provider, { onDecision: (e) => void longEvents.push(e) })(longCtx, async () => {});
    expect(longEvents[0]?.requestId).toBeUndefined();

    // Clamps non-finite clock values to durationMs: 0
    const nanEvents: AuthAuditEvent[] = [];
    await authenticate(provider, {
      clock: () => Number.NaN,
      onDecision: (e) => void nanEvents.push(e),
    })(createMockContext(), async () => {});
    expect(nanEvents[0]?.durationMs).toBe(0);
    expect(Number.isFinite(nanEvents[0]?.durationMs)).toBe(true);
  });

  it('supports opaque [REDACTED] default, custom hashIdentifier, and salted sync SHA-256 with 0 collisions across 100k IDs', { timeout: 15_000 }, () => {
    const base: AuthAuditEvent = {
      timestamp: 1000,
      stage: 'authorize',
      decision: 'allow',
      reasonCode: 'AUTHZ_ALLOWED',
      httpStatus: 200,
      principalId: 'user-42',
      tenantId: 'tenant-7',
      sessionId: 'sess-9',
      impersonatorId: 'admin-1',
      requestId: 'req-123',
      durationMs: 4,
    };

    const defaultMin = buildAuditEvent(base, true);
    expect(defaultMin.principalId).toBe('[REDACTED]');
    expect(defaultMin.tenantId).toBe('[REDACTED]');
    expect(defaultMin.sessionId).toBe('[REDACTED]');
    expect(defaultMin.impersonatorId).toBe('[REDACTED]');
    expect(defaultMin.requestId).toBe('req-123');
    expect(defaultMin.durationMs).toBe(4);

    const customMin = buildAuditEvent(base, true, {
      hashIdentifier: (v) => `hmac:${v.length}`,
    });
    expect(customMin.principalId).toBe('hmac:7');

    const salt = 'super-secret-salt-2026';
    const expected = `redacted:${createHash('sha256').update(`${salt.length}:${salt}\0user-42`).digest('hex').slice(0, 32)}`;
    const saltedMin = buildAuditEvent(base, true, { auditHashSalt: salt });
    expect(saltedMin.principalId).toBe(expected);
    expect(saltedMin.principalId).toMatch(/^redacted:[0-9a-f]{32}$/);

    // Length-prefixed salt framing prevents embedded NUL boundary collisions
    const nulA = buildAuditEvent({ ...base, principalId: 'c' }, true, { auditHashSalt: 'a\0b' });
    const nulB = buildAuditEvent({ ...base, principalId: 'b\0c' }, true, { auditHashSalt: 'a' });
    expect(nulA.principalId).not.toBe(nulB.principalId);

    const otherSaltMin = buildAuditEvent(base, true, { auditHashSalt: 'different-salt' });
    expect(otherSaltMin.principalId).not.toBe(saltedMin.principalId);

    const seen = new Set<string>();
    const total = 100_000;
    for (let i = 0; i < total; i++) {
      const ev = buildAuditEvent({ ...base, principalId: `user-${String(i)}` }, true, {
        auditHashSalt: salt,
      });
      seen.add(ev.principalId!);
    }
    expect(seen.size).toBe(total);

    const emitted: AuthAuditEvent[] = [];
    void emitAudit((e) => void emitted.push(e), false, base, true, { auditHashSalt: salt });
    expect(emitted[0]?.principalId).toBe(expected);
  });
});

describe('hot-path allocations and single-pass normalization', () => {
  it('forwards ctx.signal directly when present and uses isolated per-request AbortSignal without leaking listeners when absent', async () => {
    const signals: AbortSignal[] = [];
    const mw = authorize((_ctx, _auth, signal) => {
      signal.addEventListener('abort', () => {}, { once: true });
      signals.push(signal);
      return true;
    });

    const outerController = new AbortController();
    const ctxWithSignal = createMockContext();
    Object.defineProperty(ctxWithSignal, 'signal', { value: outerController.signal });
    setAuth(ctxWithSignal, createTestAuthContext());

    const ctx1 = createMockContext();
    Object.defineProperty(ctx1, 'signal', { value: undefined });
    setAuth(ctx1, createTestAuthContext());
    const ctx2 = createMockContext();
    Object.defineProperty(ctx2, 'signal', { value: undefined });
    setAuth(ctx2, createTestAuthContext());

    await mw(ctxWithSignal, async () => {});
    await mw(ctx1, async () => {});
    await mw(ctx2, async () => {});

    expect(signals).toHaveLength(3);
    expect(signals[0]).toBe(outerController.signal);
    expect(signals[1]).toBeInstanceOf(AbortSignal);
    expect(signals[2]).toBeInstanceOf(AbortSignal);
    expect(signals[1]).not.toBe(signals[2]);
    expect(signals[1]?.aborted).toBe(false);
  });

  it('skips redundant cloning/normalization on already-normalized lists, scopes, principals, and auth contexts', async () => {
    const roles = freezeStringList(['admin', 'editor']);
    expect(freezeStringList(roles)).toBe(roles);

    const scope = normalizeScope({
      tenantId: 't-1',
      path: [{ kind: 'branch', id: 'b-1' }],
      metadata: { region: 'us' },
    });
    expect(normalizeScope(scope)).toBe(scope);

    const principal = normalizePrincipal({
      id: 'u-1',
      roles,
      permissions: ['docs:read'],
      claims: { plan: 'pro' },
    });
    expect(normalizePrincipal(principal)).toBe(principal);
    expect(principal.roles).toBe(roles);

    const auth = normalizeAuthContext({
      status: 'authenticated',
      authenticated: true,
      provider: 'jwt',
      principal,
      roles,
      permissions: principal.permissions,
      scope,
    }) as AuthenticatedAuth;
    expect(normalizeAuthContext(auth)).toBe(auth);

    const ctx = createMockContext();
    setAuth(ctx, createTestAuthContext());
    await resolveAuthority({
      resolve: () => ({
        status: 'active',
        scope,
        roles,
        permissions: principal.permissions,
        claims: { tier: 'enterprise' },
      }),
    })(ctx, async () => {});

    const stored = requireAuth(ctx);
    expect(stored.scope).toBe(scope);
    expect(stored.roles).toBe(roles);
    expect(stored.principal.roles).toBe(roles);
    expect(stored.permissions).toBe(principal.permissions);
    expect(stored.principal.permissions).toBe(principal.permissions);

    const tampered = { ...stored, roles: ['superadmin'] };
    const renormalized = normalizeAuthContext(tampered) as AuthenticatedAuth;
    expect(renormalized).not.toBe(tampered);
    expect(renormalized.principal.roles).toEqual(['superadmin']);
  });
});

describe('consumer DX builders, type-only generics, and 2-arg auth.protect overload', () => {
  it('builds AuthResolution results with okAuth(), unauthenticated(), abstain(), and narrows with isAuthenticated()', async () => {
    const mutableRoles = ['editor'];
    const hostileClaims: Record<string, unknown> = { ok: true };
    Object.defineProperty(hostileClaims, '__proto__', {
      value: { polluted: true },
      enumerable: true,
    });
    const res = okAuth({
      id: 'user-7',
      roles: mutableRoles,
      permissions: ['docs:write'],
      claims: hostileClaims,
      email: 'e@example.com',
      scope: { tenantId: 't-7' },
    });
    mutableRoles.push('superadmin');
    expect(res.status).toBe('authenticated');
    expect(res.auth.authenticated).toBe(true);
    expect(res.auth.authoritySource).toBe('token');
    expect(res.auth.principal.id).toBe('user-7');
    expect(Object.isFrozen(res.auth.roles)).toBe(true);
    expect(res.auth.roles).toEqual(['editor']);
    expect(res.auth.principal.roles).toEqual(['editor']);
    expect(res.auth.principal.permissions).toEqual(['docs:write']);
    expect(Object.hasOwn(res.auth.principal.claims, '__proto__')).toBe(false);
    expect(res.auth.principal.claims).toEqual({ ok: true });
    expect(res.auth.provider).toBe('');

    const ctx = createMockContext();
    await authenticate({ name: 'magic-link', authenticate: () => res })(ctx, async () => {});
    const read: AuthContext | undefined = getAuth(ctx);
    expect(isAuthenticated(read)).toBe(true);
    if (isAuthenticated(read)) {
      expect(read.provider).toBe('magic-link');
      expect(read.principal.provider).toBe('magic-link');
      expect(read.principal.email).toBe('e@example.com');
    }

    expect(isAuthenticated(undefined)).toBe(false);
    expect(isAuthenticated({ status: 'unauthenticated', authenticated: false })).toBe(false);

    expect(unauthenticated('bad token', { code: 'AUTH_INVALID_CREDENTIALS', statusCode: 401 })).toEqual({
      status: 'unauthenticated',
      reason: 'bad token',
      code: 'AUTH_INVALID_CREDENTIALS',
      statusCode: 401,
    });
    expect(abstain('no header')).toEqual({
      status: 'abstain',
      reason: 'no header',
    });
  });

  it('flows TRole and TPermission generics cleanly with zero casts and supports 2-arg auth.protect(evaluator, options)', async () => {
    type Role = 'admin' | 'editor' | 'viewer';
    type Permission = 'docs:read' | 'docs:write';

    const auth = createAuth<Role, Permission>({
      provider: {
        name: 'typed',
        authenticate: () =>
          okAuth<Role, Permission>({
            id: 'typed-user',
            roles: ['editor'],
            permissions: ['docs:read'],
            scope: { tenantId: 't-1' },
          }),
      },
    });

    const typedPolicy: PolicyEvaluator<Role, Permission> = (_ctx, currentAuth) => {
      const firstRole: Role | undefined = currentAuth.roles[0];
      const firstPerm: Permission | undefined = currentAuth.permissions[0];
      return firstRole === 'editor' && firstPerm === 'docs:read';
    };

    const events: AuthAuditEvent[] = [];
    const mwAllow = auth.protect(typedPolicy, {
      name: 'typed-allow',
      onDecision: (e) => void events.push(e),
    });
    const ctxAllow = createMockContext();
    const nextAllow = vi.fn(async () => {});
    await mwAllow(ctxAllow, nextAllow);
    expect(nextAllow).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.stage === 'authorize' && e.decision === 'allow')).toBe(true);

    const mwRoleDeny = auth.protect(requireRole<Role>('admin'), {
      crossTenantDenialMode: '404',
    });
    const roleErr = await catchMiddlewareError(mwRoleDeny, createMockContext(), async () => {});
    expect(roleErr).toBeInstanceOf(ForbiddenError);

    const mwPermAllow = auth.protect(requirePermission<Permission>('docs:read'), {
      timeoutMs: 500,
    });
    const nextPerm = vi.fn(async () => {});
    await mwPermAllow(createMockContext(), nextPerm);
    expect(nextPerm).toHaveBeenCalledTimes(1);

    const mwCross404 = auth.protect(
      () => ({ allow: false, crossTenant: true, reasonCode: 'AUTHZ_CROSS_TENANT_DENIED' }),
      { crossTenantDenialMode: '404' }
    );
    const crossErr = await catchMiddlewareError(mwCross404, createMockContext(), async () => {});
    expect(crossErr).toBeInstanceOf(NotFoundError);
    expect((crossErr as HttpError).status).toBe(404);

    // 2-arg protect(evaluatorObj, options) must not drop options when evaluatorObj carries extra fields like `action`
    const policyObjWithAction = {
      name: 'del',
      action: 'delete',
      evaluate: () => ({ allow: false as const, crossTenant: true }),
    };
    const mwObj2Arg = auth.protect(policyObjWithAction, {
      name: 'edge-name',
      crossTenantDenialMode: '404',
    });
    expect((mwObj2Arg as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe('edge-name');
    expect((mwObj2Arg as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]).toBe(404);
    const obj2ArgErr = await catchMiddlewareError(mwObj2Arg, createMockContext(), async () => {});
    expect(obj2ArgErr).toBeInstanceOf(NotFoundError);
    expect((obj2ArgErr as HttpError).status).toBe(404);
  });

  it('preserves generic <TRole, TPermission> types on getAuth and requireAuth with string defaults', () => {
    type Role = 'admin' | 'teacher';
    type Permission = 'grades:write' | 'grades:read';

    const ctx = createMockContext();
    setAuth(
      ctx,
      createTestAuthContext({
        roles: ['teacher'],
        permissions: ['grades:write'],
      })
    );

    const typedOpt = getAuth<Role, Permission>(ctx);
    expect(typedOpt?.status).toBe('authenticated');
    if (typedOpt?.status === 'authenticated') {
      const roles: readonly Role[] = typedOpt.roles;
      const perms: readonly Permission[] = typedOpt.permissions;
      expect(roles).toEqual(['teacher']);
      expect(perms).toEqual(['grades:write']);
    }

    const typedReq = requireAuth<Role, Permission>(ctx);
    const reqRoles: readonly Role[] = typedReq.roles;
    const reqPerms: readonly Permission[] = typedReq.permissions;
    expect(reqRoles).toEqual(['teacher']);
    expect(reqPerms).toEqual(['grades:write']);

    const untyped = requireAuth(ctx);
    const untypedRoles: readonly string[] = untyped.roles;
    expect(untypedRoles).toEqual(['teacher']);

    const anonCtx = createMockContext();
    expect(() => requireAuth<Role, Permission>(anonCtx)).toThrow(UnauthorizedError);
  });
});
