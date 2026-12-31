import { describe, expect, it, vi } from 'vitest';
import { MIDDLEWARE_NAME_KEY } from '@nextrush/stage-meta';
import {
  authorize,
  buildScopedFilter,
  forbidImpersonation,
  requirePermission,
  requireRole,
  requireScope,
  setAuth,
  validateScopeConstraints,
  type AuthAuditEvent,
  type PolicyEvaluatorObject,
} from '../index.js';
import { asImpersonator, createTestAuthContext } from '../testing.js';
import { createMockContext, runMiddleware } from './_helpers.js';

describe('authorize, evaluators, timeout, constraints, and audit', () => {
  it('accepts both plain function and { evaluate } object evaluators', async () => {
    const fnEvaluator = vi.fn((_ctx, auth, signal: AbortSignal) => {
      expect(signal).toBeInstanceOf(AbortSignal);
      return auth.principal.id === 'u-1';
    });
    const objEvaluator: PolicyEvaluatorObject = {
      name: 'custom-policy',
      evaluate: vi.fn((_ctx, auth, signal: AbortSignal) => {
        expect(signal).toBeInstanceOf(AbortSignal);
        return { allow: auth.roles.includes('editor') };
      }),
    };

    const ctx = createMockContext();
    setAuth(ctx, createTestAuthContext({ principal: { id: 'u-1', roles: ['editor'], permissions: [], claims: {} }, roles: ['editor'] }));

    const next1 = vi.fn(async () => {});
    await authorize(fnEvaluator)(ctx, next1);
    expect(next1).toHaveBeenCalledTimes(1);

    const next2 = vi.fn(async () => {});
    await authorize(objEvaluator)(ctx, next2);
    expect(next2).toHaveBeenCalledTimes(1);
  });

  it('aborts composed signal and throws 503 AUTHZ_EVALUATOR_TIMEOUT on timeout with 0 default retries', async () => {
    let attempts = 0;
    let observedSignal: AbortSignal | undefined;

    const slowEvaluator = async (_ctx: unknown, _auth: unknown, signal: AbortSignal): Promise<boolean> => {
      attempts += 1;
      observedSignal = signal;
      return new Promise<boolean>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    };

    const ctx = createMockContext();
    setAuth(ctx, createTestAuthContext());
    const next = vi.fn(async () => {});

    await expect(authorize(slowEvaluator, { timeoutMs: 25 })(ctx, next)).rejects.toMatchObject({
      status: 503,
      code: 'AUTHZ_EVALUATOR_TIMEOUT',
      retryable: true,
    });

    expect(attempts).toBe(1);
    expect(observedSignal?.aborted).toBe(true);
    expect(next).not.toHaveBeenCalled();
  });

  it('propagates caller ctx.signal abort into the evaluator signal', async () => {
    const controller = new AbortController();
    let seenAborted = false;
    const mw = authorize(async (_ctx, _auth, signal) => {
      controller.abort();
      seenAborted = signal.aborted;
      return false;
    });

    const ctx = createMockContext({ signal: controller.signal });
    setAuth(ctx, createTestAuthContext());
    await expect(mw(ctx, async () => {})).rejects.toMatchObject({
      status: 403,
      code: 'AUTHZ_DENIED',
    });
    expect(seenAborted).toBe(true);
  });

  it('maps unexpected evaluator throw to 500 AUTHZ_EVALUATION_FAILED (distinct from 403 denial)', async () => {
    const events: AuthAuditEvent[] = [];
    const ctx = createMockContext();
    setAuth(ctx, createTestAuthContext());

    await expect(
      runMiddleware(
        authorize(
          () => {
            throw new Error('database connection dropped');
          },
          { onDecision: (e) => void events.push(e) }
        ),
        ctx,
        async () => {}
      )
    ).rejects.toMatchObject({
      status: 500,
      code: 'AUTHZ_EVALUATION_FAILED',
    });

    expect(events).toHaveLength(1);
    expect(events[0]?.decision).toBe('error');
    expect(events[0]?.reasonCode).toBe('AUTHZ_EVALUATION_FAILED');
    expect(events[0]?.httpStatus).toBe(500);
  });

  it('masks HTTP status as 404 when crossTenantDenialMode is "404" while audit still receives deny + reasonCode', async () => {
    const events: AuthAuditEvent[] = [];
    const ctx = createMockContext();
    setAuth(ctx, createTestAuthContext({ scope: { tenantId: 'tenant-a' } }));

    await expect(
      runMiddleware(
        authorize(requireScope({ tenantId: 'tenant-b' }), {
          crossTenantDenialMode: '404',
          onDecision: (e) => void events.push(e),
        }),
        ctx,
        async () => {}
      )
    ).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Not Found',
      fix: undefined,
    });

    expect(events).toHaveLength(1);
    expect(events[0]?.decision).toBe('deny');
    expect(events[0]?.reasonCode).toBe('AUTHZ_SCOPE_DENIED');
    expect(events[0]?.crossTenant).toBe(true);
    expect(events[0]?.httpStatus).toBe(404);
  });

  it('validates ScopeConstraint allowlist, rejects unknown fields/ops/proto keys, and forbids tenantId override', () => {
    const valid = validateScopeConstraints(
      [{ field: 'status', op: 'in', value: ['open', 'pending'] }],
      { allowedFields: ['status', 'ownerId'], allowedOps: ['eq', 'in'], tenantId: 'tenant-a' }
    );
    expect(valid).toEqual([{ field: 'status', op: 'in', value: ['open', 'pending'] }]);
    expect(Object.isFrozen(valid)).toBe(true);

    expect(() =>
      validateScopeConstraints([{ field: 'secret', op: 'eq', value: 'x' }], {
        allowedFields: ['status'],
      })
    ).toThrow(expect.objectContaining({ code: 'AUTHZ_CONSTRAINT_INVALID' }));

    expect(() =>
      validateScopeConstraints([{ field: 'status', op: 'not_in', value: ['closed'] }], {
        allowedFields: ['status'],
        allowedOps: ['eq', 'in'],
      })
    ).toThrow(expect.objectContaining({ code: 'AUTHZ_CONSTRAINT_INVALID' }));

    expect(() =>
      validateScopeConstraints([{ field: '__proto__', op: 'eq', value: 'x' }], {
        allowedFields: ['__proto__'],
      })
    ).toThrow(expect.objectContaining({ code: 'AUTHZ_CONSTRAINT_INVALID' }));

    expect(() =>
      validateScopeConstraints([{ field: 'tenantId', op: 'eq', value: 'tenant-b' }], {
        allowedFields: ['tenantId', 'status'],
        tenantId: 'tenant-a',
      })
    ).toThrow(expect.objectContaining({ code: 'AUTHZ_CONSTRAINT_INVALID' }));

    const anchored = buildScopedFilter(
      { tenantId: 'tenant-a' },
      [{ field: 'status', op: 'eq', value: 'open' }],
      { allowedFields: ['status'] }
    );
    expect(anchored).toEqual([
      { field: 'tenantId', op: 'eq', value: 'tenant-a' },
      { field: 'status', op: 'eq', value: 'open' },
    ]);
  });

  it('enforces mandatoryAudit synchronously at construction and fails closed (500) when onDecision throws at runtime', async () => {
    expect(() => authorize(() => true, { mandatoryAudit: true })).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTHZ_AUDIT_REQUIRED' })
    );

    const ctx = createMockContext();
    setAuth(ctx, createTestAuthContext());
    const next = vi.fn(async () => {});

    await expect(
      runMiddleware(
        authorize(() => true, {
          mandatoryAudit: true,
          onDecision: () => {
            throw new Error('audit sink offline');
          },
        }),
        ctx,
        next
      )
    ).rejects.toMatchObject({
      status: 500,
      code: 'AUTHZ_AUDIT_FAILED',
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('minimizes direct identifiers in audit events when minimizeAuditIdentifiers is true', async () => {
    const events: AuthAuditEvent[] = [];
    const ctx = createMockContext();
    const auth = asImpersonator(
      createTestAuthContext({
        principal: { id: 'user-secret-999', roles: [], permissions: [], claims: {} },
        sessionId: 'sess-secret-888',
        scope: { tenantId: 'tenant-secret-777' },
      }),
      {
        actorId: 'admin-secret-666',
        reason: 'support',
        expiresAt: Date.now() + 60_000,
        allowedActions: ['read'],
      }
    );
    setAuth(ctx, auth);

    await authorize(() => true, {
      minimizeAuditIdentifiers: true,
      onDecision: (e) => void events.push(e),
    })(ctx, async () => {});

    expect(events).toHaveLength(1);
    const event = events[0]!;
    expect(event.minimized).toBe(true);
    expect(event.principalId).not.toBe('user-secret-999');
    expect(event.sessionId).not.toBe('sess-secret-888');
    expect(event.tenantId).not.toBe('tenant-secret-777');
    expect(event.impersonatorId).not.toBe('admin-secret-666');
    expect(event.principalId).toBe('[REDACTED]');
    expect(event.tenantId).toBe('[REDACTED]');
    expect(event.sessionId).toBe('[REDACTED]');
    expect(event.impersonatorId).toBe('[REDACTED]');
    expect(event.reason).toBeUndefined();
  });

  it('omits free-text reason on deny events when minimizeAuditIdentifiers is true', async () => {
    const events: AuthAuditEvent[] = [];
    const ctx = createMockContext();
    setAuth(ctx, createTestAuthContext());

    await expect(
      runMiddleware(
        authorize(() => ({ allow: false, reason: 'user alice@example.com denied on org secret-corp' }), {
          minimizeAuditIdentifiers: true,
          onDecision: (e) => void events.push(e),
        }),
        ctx,
        async () => {}
      )
    ).rejects.toMatchObject({ status: 403 });

    expect(events).toHaveLength(1);
    expect(events[0]?.minimized).toBe(true);
    expect(events[0]?.reason).toBeUndefined();
  });

  it('emits deny audit event when validateScopeConstraints rejects evaluator constraints inside authorize()', async () => {
    const events: AuthAuditEvent[] = [];
    const ctx = createMockContext();
    setAuth(ctx, createTestAuthContext());

    const mw = authorize(
      () => ({
        allow: true,
        constraints: [{ field: 'tenantId', op: 'eq', value: 'tenant-evil' }],
      }),
      {
        name: 'constrained-guard',
        constraintValidation: { allowedFields: ['tenantId', 'status'] },
        onDecision: (e) => void events.push(e),
      }
    );
    expect((mw as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe('constrained-guard');

    await expect(runMiddleware(mw, ctx, async () => {})).rejects.toMatchObject({
      status: 403,
      code: 'AUTHZ_CONSTRAINT_INVALID',
    });

    expect(events).toHaveLength(1);
    expect(events[0]?.decision).toBe('deny');
    expect(events[0]?.reasonCode).toBe('AUTHZ_CONSTRAINT_INVALID');
    expect(events[0]?.httpStatus).toBe(403);
  });

  it('deep-clones and freezes constraint.value and rejects tenantId constraints without canonical scope', () => {
    const list = ['open', 'pending'];
    const nested = { inner: ['a'] };
    const validated = validateScopeConstraints(
      [
        { field: 'status', op: 'in', value: list },
        { field: 'meta', op: 'eq', value: nested },
      ],
      { allowedFields: ['status', 'meta'] }
    );
    list.push('tampered');
    nested.inner.push('tampered');

    expect(validated[0]?.value).toEqual(['open', 'pending']);
    expect(Object.isFrozen(validated[0]?.value)).toBe(true);
    const metaValue = validated[1]?.value as { inner: string[] } | undefined;
    expect(metaValue?.inner).toEqual(['a']);
    expect(Object.isFrozen(metaValue?.inner)).toBe(true);

    expect(() =>
      validateScopeConstraints([{ field: 'tenantId', op: 'eq', value: 'tenant-x' }], {
        allowedFields: ['tenantId'],
      })
    ).toThrow(expect.objectContaining({ status: 403, code: 'AUTHZ_CONSTRAINT_INVALID' }));
  });

  it('supports requireRole, requirePermission, and forbidImpersonation helpers', async () => {
    const ctx = createMockContext();
    setAuth(
      ctx,
      asImpersonator(
        createTestAuthContext({
          roles: ['editor'],
          permissions: ['docs:read'],
        }),
        { actorId: 'admin', reason: 'help', expiresAt: Date.now() + 60_000, allowedActions: ['docs:read'] }
      )
    );

    await expect(
      runMiddleware(authorize(requireRole(['admin', 'owner'])), ctx, async () => {})
    ).rejects.toMatchObject({
      status: 403,
      code: 'AUTHZ_DENIED',
    });

    const roleNext = vi.fn(async () => {});
    await authorize(requireRole(['admin', 'editor']))(ctx, roleNext);
    expect(roleNext).toHaveBeenCalledTimes(1);

    await expect(
      runMiddleware(authorize(requirePermission(['docs:read', 'docs:write'])), ctx, async () => {})
    ).rejects.toMatchObject({
      status: 403,
      code: 'AUTHZ_DENIED',
    });

    await expect(
      runMiddleware(authorize(forbidImpersonation()), ctx, async () => {})
    ).rejects.toMatchObject({
      status: 403,
      code: 'AUTH_IMPERSONATION_FORBIDDEN',
    });
  });

  it('covers requireRole/requirePermission empty and mode variants, requireScope edge cases, and non-impersonated allow', async () => {
    const baseCtx = createMockContext();
    setAuth(
      baseCtx,
      createTestAuthContext({
        roles: ['editor', 'reviewer'],
        permissions: ['docs:read'],
      })
    );

    await expect(runMiddleware(authorize(requireRole([])), baseCtx, async () => {})).rejects.toMatchObject({
      status: 403,
      code: 'AUTHZ_DENIED',
    });

    const allRoleNext = vi.fn(async () => {});
    await authorize(requireRole(['editor', 'reviewer'], { mode: 'all' }))(baseCtx, allRoleNext);
    expect(allRoleNext).toHaveBeenCalledTimes(1);

    await expect(
      runMiddleware(authorize(requireRole(['editor', 'admin'], { mode: 'all' })), baseCtx, async () => {})
    ).rejects.toMatchObject({ status: 403, code: 'AUTHZ_DENIED' });

    await expect(
      runMiddleware(authorize(requirePermission([])), baseCtx, async () => {})
    ).rejects.toMatchObject({ status: 403, code: 'AUTHZ_DENIED' });

    const anyPermNext = vi.fn(async () => {});
    await authorize(requirePermission(['docs:write', 'docs:read'], { mode: 'any' }))(baseCtx, anyPermNext);
    expect(anyPermNext).toHaveBeenCalledTimes(1);

    await expect(
      runMiddleware(authorize(requireScope(() => undefined)), baseCtx, async () => {})
    ).rejects.toMatchObject({ status: 403, code: 'AUTHZ_SCOPE_DENIED' });

    await expect(
      runMiddleware(authorize(requireScope({ tenantId: 't-1' })), baseCtx, async () => {})
    ).rejects.toMatchObject({ status: 403, code: 'AUTHZ_SCOPE_DENIED' });

    const scopedCtx = createMockContext();
    const mainScope = { tenantId: 't-1', path: [{ kind: 'branch', id: 'main' }] };
    const otherScope = { tenantId: 't-1', path: [{ kind: 'branch', id: 'other' }] };
    setAuth(scopedCtx, createTestAuthContext({ scope: mainScope }));
    const scopeEvents: AuthAuditEvent[] = [];
    await expect(
      runMiddleware(
        authorize(requireScope(otherScope), {
          onDecision: (e) => void scopeEvents.push(e),
        }),
        scopedCtx,
        async () => {}
      )
    ).rejects.toMatchObject({ status: 403, code: 'AUTHZ_SCOPE_DENIED' });
    expect(scopeEvents[0]?.crossTenant).toBeUndefined();
    expect(
      requireScope(otherScope).evaluate(
        scopedCtx,
        createTestAuthContext({ scope: mainScope }),
        new AbortController().signal
      )
    ).toMatchObject({ allow: false, reasonCode: 'AUTHZ_SCOPE_DENIED', crossTenant: false });

    const impNext = vi.fn(async () => {});
    await authorize(forbidImpersonation())(baseCtx, impNext);
    expect(impNext).toHaveBeenCalledTimes(1);
  });

  it('handles missing mandatory audit hook, sync/async audit failures, and minimized event optional fields', async () => {
    const { buildAuditEvent, emitAudit } = await import('../audit.js');
    const baseEvent: AuthAuditEvent = {
      timestamp: 1000,
      stage: 'authorize',
      decision: 'deny',
      reasonCode: 'AUTHZ_DENIED',
      reason: 'pii-reason',
      httpStatus: 403,
      provider: 'jwt',
      method: 'POST',
      path: '/items',
      crossTenant: true,
      durationMs: 12,
    };

    expect(() => emitAudit(undefined, true, baseEvent, false)).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTHZ_AUDIT_REQUIRED' })
    );
    expect(emitAudit(undefined, false, baseEvent, false)).toBeUndefined();
    expect(
      emitAudit(
        () => {
          throw new Error('non-mandatory failure');
        },
        false,
        baseEvent,
        false
      )
    ).toBeUndefined();

    await expect(
      emitAudit(async () => Promise.reject(new Error('sink down')), true, baseEvent, false)
    ).rejects.toMatchObject({ status: 500, code: 'AUTHZ_AUDIT_FAILED' });

    await expect(
      emitAudit(async () => Promise.reject(new Error('sink down')), false, baseEvent, false)
    ).resolves.toBeUndefined();

    const minimized = buildAuditEvent(baseEvent, true);
    expect(minimized.minimized).toBe(true);
    expect(minimized.reason).toBeUndefined();
    expect(minimized.crossTenant).toBe(true);
    expect(minimized.durationMs).toBe(12);
    expect(minimized.principalId).toBeUndefined();
    expect(minimized.tenantId).toBeUndefined();
    expect(minimized.sessionId).toBeUndefined();
    expect(minimized.impersonatorId).toBeUndefined();
  });
});
