import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { TENANT_CONTEXT_KEY } from '@nextrush/stage-meta';
import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createAuth, okAuth, requirePermission } from '../index.js';
import { createTestAuthContext, mockAuthProvider } from '../testing.js';

describe('createTestAuthContext() scoped grants forwarding', () => {
  it('preserves frozen grants and enforces one-way ancestor allow vs sibling deny against an ambient narrowed tenant', async () => {
    const ancestorGrant = {
      tenantId: 'acme',
      path: [{ kind: 'company', id: 'c1' }],
      roles: ['manager'],
      permissions: ['payroll:read'],
    };

    const ctx = createTestAuthContext({ grants: [ancestorGrant] });
    expect(ctx.grants).toHaveLength(1);
    expect(Object.isFrozen(ctx.grants)).toBe(true);
    expect(ctx.grants?.[0]?.tenantId).toBe('acme');

    const runWithGrants = async (grants: (typeof ancestorGrant)[]) => {
      const auth = createAuth({
        provider: mockAuthProvider(() =>
          okAuth({
            id: 'test-user',
            grants,
          })
        ),
      });
      const router = createRouter();
      const app = createApp({ router });
      app.use((c: Context, next) => {
        Object.defineProperty(c.state, TENANT_CONTEXT_KEY, {
          value: {
            tenantId: 'acme',
            path: [
              { kind: 'company', id: 'c1' },
              { kind: 'branch', id: 'b1' },
            ],
            data: {},
          },
          enumerable: false,
          configurable: true,
        });
        return next();
      });
      app.get('/payroll', auth.protect(requirePermission('payroll:read')), (c) => {
        c.json({ ok: true });
      });
      return toFetchHandler(app)(new Request('http://localhost/payroll'));
    };

    const allowed = await runWithGrants([ancestorGrant]);
    expect(allowed.status, await allowed.clone().text()).toBe(200);

    const siblingDenied = await runWithGrants([
      {
        tenantId: 'acme',
        path: [{ kind: 'company', id: 'c2' }],
        roles: ['manager'],
        permissions: ['payroll:read'],
      },
    ]);
    expect(siblingDenied.status).toBe(403);
  });
});
