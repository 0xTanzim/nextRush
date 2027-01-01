import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { MIDDLEWARE_NAME_KEY } from '@nextrush/stage-meta';
import {
  authorize,
  requireAuth,
  requirePermission,
  resolveAuthority,
  setAuth,
  type AuthAuditEvent,
  type AuthorityResolution,
  type ImpersonationContext,
} from '../index.js';
import { asImpersonator, createMemoryReplayStore, createTestAuthContext, mockAuthorityResolver } from '../testing.js';
import { createMockContext, runMiddleware } from './_helpers.js';

describe('resolveAuthority, tenant scope, and impersonation', () => {
  it('replaces stale token roles and permissions canonically instead of merging (Tenant A 200 vs Tenant B 403)', async () => {
    const staleTokenAuth = createTestAuthContext({
      principal: {
        id: 'user-1',
        roles: ['owner'],
        permissions: ['invoices:write', 'invoices:delete'],
        claims: { sub: 'user-1' },
      },
      roles: ['owner'],
      permissions: ['invoices:write', 'invoices:delete'],
    });

    const resolver = mockAuthorityResolver(({ requested }): AuthorityResolution => {
      if (requested?.tenantId === 'tenant-a') {
        return {
          status: 'active',
          scope: { tenantId: 'tenant-a', path: [{ kind: 'branch', id: 'main' }] },
          roles: ['editor'],
          permissions: ['invoices:write'],
          authorityVersion: 7,
        };
      }
      if (requested?.tenantId === 'tenant-b') {
        return {
          status: 'active',
          scope: { tenantId: 'tenant-b', path: [{ kind: 'branch', id: 'main' }] },
          roles: ['viewer'],
          permissions: ['invoices:read'],
          authorityVersion: 3,
        };
      }
      return { status: 'not_member', reason: 'no membership' };
    });

    const authorityMw = resolveAuthority(resolver, {
      extractRequestedScope: (ctx) => ({ tenantId: ctx.get('x-tenant-id') }),
    });
    const guardMw = authorize(requirePermission('invoices:write'));

    const ctxA = createMockContext({ headers: { 'x-tenant-id': 'tenant-a' } });
    setAuth(ctxA, staleTokenAuth);
    const nextA = vi.fn(async () => {});
    await authorityMw(ctxA, async () => {
      await guardMw(ctxA, nextA);
    });
    expect(nextA).toHaveBeenCalledTimes(1);
    const authA = requireAuth(ctxA);
    expect(authA.roles).toEqual(['editor']);
    expect(authA.permissions).toEqual(['invoices:write']);
    expect(authA.principal.roles).toEqual(['editor']);
    expect(authA.principal.permissions).toEqual(['invoices:write']);
    expect(authA.authoritySource).toBe('authority');
    expect(authA.authorityVersion).toBe(7);

    const ctxB = createMockContext({ headers: { 'x-tenant-id': 'tenant-b' } });
    setAuth(ctxB, staleTokenAuth);
    const nextB = vi.fn(async () => {});
    await expect(
      runMiddleware(authorityMw, ctxB, async () => {
        await guardMw(ctxB, nextB);
      })
    ).rejects.toMatchObject({
      status: 403,
      code: 'AUTHZ_DENIED',
    });
    expect(nextB).not.toHaveBeenCalled();
    expect(requireAuth(ctxB).permissions).toEqual(['invoices:read']);
  });

  it('rejects inactive and not_member authority resolutions with 403 AUTHZ_SCOPE_DENIED', async () => {
    const inactive = mockAuthorityResolver({ status: 'inactive', reason: 'suspended' });
    const notMember = mockAuthorityResolver({ status: 'not_member', reason: 'unknown tenant' });

    const ctx1 = createMockContext();
    setAuth(ctx1, createTestAuthContext());
    await expect(runMiddleware(resolveAuthority(inactive), ctx1, async () => {})).rejects.toMatchObject({
      status: 403,
      code: 'AUTHZ_SCOPE_DENIED',
    });

    const ctx2 = createMockContext();
    setAuth(ctx2, createTestAuthContext());
    await expect(runMiddleware(resolveAuthority(notMember), ctx2, async () => {})).rejects.toMatchObject({
      status: 403,
      code: 'AUTHZ_SCOPE_DENIED',
    });
  });

  it('rejects tampered requested branch-switcher hint with 403 AUTHZ_SCOPE_DENIED', async () => {
    const resolver = mockAuthorityResolver({
      status: 'active',
      scope: { tenantId: 'tenant-a', path: [{ kind: 'branch', id: 'branch-allowed' }] },
      roles: ['member'],
      permissions: ['docs:read'],
    });

    const ctx = createMockContext({ headers: { 'x-branch-id': 'branch-spoofed' } });
    setAuth(ctx, createTestAuthContext());
    const next = vi.fn(async () => {});

    await expect(
      runMiddleware(
        resolveAuthority(resolver, {
          extractRequestedScope: (c) => {
            const branchId = c.get('x-branch-id');
            return branchId !== undefined ? { tenantId: 'tenant-a', path: [{ kind: 'branch', id: branchId }] } : undefined;
          },
        }),
        ctx,
        next
      )
    ).rejects.toMatchObject({
      status: 403,
      code: 'AUTHZ_SCOPE_DENIED',
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('enforces ImpersonationContext expiry, non-empty reason, no nesting, and deny-by-default allowedActions ceiling', async () => {
    const now = 1_700_000_000_000;
    const resolver = mockAuthorityResolver({
      status: 'active',
      scope: { tenantId: 'tenant-a' },
      roles: ['admin'],
      permissions: ['*'],
    });

    const expiredAuth = asImpersonator(createTestAuthContext(), {
      actorId: 'support-1',
      reason: 'ticket-123',
      expiresAt: now - 1,
      allowedActions: ['users:read'],
    });
    const ctxExpired = createMockContext();
    setAuth(ctxExpired, expiredAuth);
    await expect(
      runMiddleware(resolveAuthority(resolver, { clock: () => now }), ctxExpired, async () => {})
    ).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_IMPERSONATION_EXPIRED',
    });

    const missingExpiry = createTestAuthContext({
      impersonation: {
        actorId: 'support-1',
        reason: 'ticket-123',
        expiresAt: Number.NaN,
        allowedActions: ['users:read'],
      } as ImpersonationContext,
    });
    const ctxMissingExpiry = createMockContext();
    setAuth(ctxMissingExpiry, missingExpiry);
    await expect(
      runMiddleware(
        resolveAuthority(resolver, { clock: () => now }),
        ctxMissingExpiry,
        async () => {}
      )
    ).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_IMPERSONATION_EXPIRED',
    });

    const emptyReason = asImpersonator(createTestAuthContext(), {
      actorId: 'support-1',
      reason: '   ',
      expiresAt: now + 60_000,
      allowedActions: ['users:read'],
    });
    const ctxEmptyReason = createMockContext();
    setAuth(ctxEmptyReason, emptyReason);
    await expect(
      runMiddleware(resolveAuthority(resolver, { clock: () => now }), ctxEmptyReason, async () => {})
    ).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_IMPERSONATION_INVALID',
    });

    const nestedSource = asImpersonator(createTestAuthContext(), {
      actorId: 'support-1',
      reason: 'ticket-1',
      expiresAt: now + 60_000,
      allowedActions: ['users:read'],
    });
    expect(() =>
      asImpersonator(nestedSource, {
        actorId: 'support-2',
        reason: 'ticket-2',
        expiresAt: now + 60_000,
        allowedActions: ['users:read'],
      })
    ).toThrow(expect.objectContaining({ status: 403, code: 'AUTH_IMPERSONATION_NESTED' }));

    const nestedTampered = createTestAuthContext({
      impersonation: {
        actorId: 'support-1',
        reason: 'ticket-1',
        expiresAt: now + 60_000,
        allowedActions: ['users:read'],
        impersonation: { actorId: 'support-0' },
      } as unknown as ImpersonationContext,
    });
    const ctxNested = createMockContext();
    setAuth(ctxNested, nestedTampered);
    await expect(
      runMiddleware(resolveAuthority(resolver, { clock: () => now }), ctxNested, async () => {})
    ).rejects.toMatchObject({
      status: 403,
      code: 'AUTH_IMPERSONATION_NESTED',
    });

    const activeImpersonation = asImpersonator(createTestAuthContext(), {
      actorId: 'support-1',
      reason: 'ticket-99',
      expiresAt: now + 60_000,
      allowedActions: ['users:read'],
    });
    const ctxAllowed = createMockContext();
    setAuth(ctxAllowed, activeImpersonation);
    const nextAllowed = vi.fn(async () => {});
    await authorize(() => true, { action: 'users:read', clock: () => now })(ctxAllowed, nextAllowed);
    expect(nextAllowed).toHaveBeenCalledTimes(1);

    const ctxDenied = createMockContext();
    setAuth(ctxDenied, activeImpersonation);
    await expect(
      runMiddleware(
        authorize(() => true, { action: 'users:delete', clock: () => now }),
        ctxDenied,
        async () => {}
      )
    ).rejects.toMatchObject({
      status: 403,
      code: 'AUTH_IMPERSONATION_FORBIDDEN',
    });
  });

  it('property: canonical authority replacement never retains any token-only role or permission', async () => {
    const permArb = fc.stringMatching(/^[a-z]{2,8}:[a-z]{2,8}$/);
    await fc.assert(
      fc.property(
        fc.uniqueArray(permArb, { maxLength: 6 }),
        fc.uniqueArray(permArb, { maxLength: 6 }),
        async (tokenPerms, authorityPerms) => {
          const auth = createTestAuthContext({
            roles: ['stale-role'],
            permissions: tokenPerms,
            principal: { id: 'u', roles: ['stale-role'], permissions: tokenPerms, claims: {} },
          });
          const resolver = mockAuthorityResolver({
            status: 'active',
            scope: { tenantId: 't-1' },
            roles: ['live-role'],
            permissions: authorityPerms,
          });
          const ctx = createMockContext();
          setAuth(ctx, auth);
          await resolveAuthority(resolver)(ctx, async () => {});

          const resolved = requireAuth(ctx);
          expect(resolved.roles).toEqual(['live-role']);
          expect(resolved.principal.roles).toEqual(['live-role']);
          expect(resolved.permissions).toEqual(authorityPerms);
          expect(resolved.principal.permissions).toEqual(authorityPerms);
          for (const p of tokenPerms) {
            if (!authorityPerms.includes(p)) {
              expect(resolved.permissions).not.toContain(p);
            }
          }
        }
      ),
      { seed: 20260403, numRuns: 50 }
    );
  });

  it('tracks replay nonces with TTL expiry and bounded capacity in createMemoryReplayStore', () => {
    let now = 1_000;
    const store = createMemoryReplayStore({ clock: () => now, maxEntries: 2 });

    expect(store.consume('n1', 500)).toBe(true);
    expect(store.consume('n1', 500)).toBe(false);
    expect(store.has?.('n1')).toBe(true);

    now = 1_600;
    expect(store.has?.('n1')).toBe(false);
    expect(store.consume('n1', 500)).toBe(true);

    expect(store.consume('n2', 500)).toBe(true);
    expect(store.consume('n3', 500)).toBe(true);
    expect(store.has?.('n1')).toBe(false);
    expect(store.has?.('n3')).toBe(true);
  });

  it('exercises createTestAuthContext optional fields, asImpersonator defaults/ids, and replay claim expiry/eviction', () => {
    const rich = createTestAuthContext({
      principal: {
        id: 'p-1',
        type: 'service',
        provider: 'oidc',
        email: 'svc@example.com',
        name: 'Service',
        claims: { tier: 'pro' },
      },
      method: 'bearer',
      sessionId: 'sess-1',
      authoritySource: 'authority',
      expiresAt: 2_000_000,
      issuedAt: 1_000_000,
      raw: { orig: true },
    });
    expect(rich.principal.type).toBe('service');
    expect(rich.principal.provider).toBe('oidc');
    expect(rich.method).toBe('bearer');
    expect(rich.sessionId).toBe('sess-1');
    expect(rich.expiresAt).toBe(2_000_000);
    expect(rich.issuedAt).toBe(1_000_000);
    expect(rich.raw).toEqual({ orig: true });

    const impDefault = asImpersonator(rich);
    expect(impDefault.impersonation?.actorId).toBe('admin-1');
    const impWithIds = asImpersonator(rich, { sessionId: 'imp-sess', ticketId: 'TICK-42' });
    expect(impWithIds.impersonation?.sessionId).toBe('imp-sess');
    expect(impWithIds.impersonation?.ticketId).toBe('TICK-42');

    let now = 1_000;
    const store = createMemoryReplayStore({ clock: () => now, maxEntries: 2 });
    expect(store.has?.('missing')).toBe(false);
    expect(store.claim({ provider: 'stripe', deliveryId: 'past', expiresAt: 1_000 })).toBe(false);
    expect(store.claim({ provider: 'stripe', deliveryId: 'd1', expiresAt: 1_500 })).toBe(true);
    expect(store.claim({ provider: 'stripe', deliveryId: 'd1', expiresAt: 2_000 })).toBe(false);
    expect(store.claim({ provider: 'stripe', deliveryId: 'd2', expiresAt: 2_500 })).toBe(true);
    now = 1_600;
    expect(store.claim({ provider: 'stripe', deliveryId: 'd3', expiresAt: 2_600 })).toBe(true);
    expect(store.claim({ provider: 'stripe', deliveryId: 'd4', expiresAt: 2_700 })).toBe(true);
    expect(store.claim({ provider: 'stripe', deliveryId: 'd2', expiresAt: 3_000 })).toBe(true);
  });

  it('emits error audit event and wraps unexpected resolver throws/rejections into 500 AuthError', async () => {
    const events: AuthAuditEvent[] = [];
    const syncThrower = mockAuthorityResolver(() => {
      throw new Error('authority db down');
    });
    const ctx1 = createMockContext();
    setAuth(ctx1, createTestAuthContext());
    await expect(
      runMiddleware(
        resolveAuthority(syncThrower, { onDecision: (e) => void events.push(e), mandatoryAudit: true }),
        ctx1,
        async () => {}
      )
    ).rejects.toMatchObject({ status: 500, code: 'AUTHZ_AUTHORITY_FAILED' });
    expect(events).toHaveLength(1);
    expect(events[0]?.stage).toBe('authority');
    expect(events[0]?.decision).toBe('error');
    expect(events[0]?.httpStatus).toBe(500);

    events.length = 0;
    const asyncThrower = mockAuthorityResolver(async () => {
      throw new Error('authority timeout');
    });
    const ctx2 = createMockContext();
    setAuth(ctx2, createTestAuthContext());
    await expect(
      runMiddleware(
        resolveAuthority(asyncThrower, { onDecision: (e) => void events.push(e) }),
        ctx2,
        async () => {}
      )
    ).rejects.toMatchObject({ status: 500, code: 'AUTHZ_AUTHORITY_FAILED' });
    expect(events).toHaveLength(1);
    expect(events[0]?.decision).toBe('error');
  });

  it('clears stale authorityVersion and replaces optional entitlements canonically', async () => {
    const stale = createTestAuthContext({
      authorityVersion: 99,
      entitlements: ['enterprise', 'beta'],
      roles: ['owner'],
      permissions: ['*'],
    });
    const resolver = mockAuthorityResolver({
      status: 'active',
      scope: { tenantId: 'tenant-x' },
      roles: ['viewer'],
      permissions: ['read'],
      entitlements: ['free'],
    });
    const mw = resolveAuthority(resolver, { name: 'live-authority' });
    expect((mw as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe('live-authority');

    const ctx = createMockContext();
    setAuth(ctx, stale);
    await mw(ctx, async () => {});
    const resolved = requireAuth(ctx);
    expect(resolved.authorityVersion).toBeUndefined();
    expect(resolved.entitlements).toEqual(['free']);
  });
});
