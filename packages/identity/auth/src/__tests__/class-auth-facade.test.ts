import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { Controller, Get, Module, registerModule } from '@nextrush/class';
import {
  abstain,
  buildScopePath,
  createAuth,
  getScopeId,
  okAuth,
  unauthenticated,
  type AuthProvider,
} from '../index.js';
import { createClassAuth } from '../class.js';

type Role = 'admin' | 'teacher';
type Permission = 'finance:read' | 'finance:write';

interface SchoolIdentity {
  readonly userId: string;
  readonly schoolId: string;
  readonly branchId?: string;
  readonly role: Role;
}

describe('createClassAuth facade and buildScopePath', () => {
  it('builds validated frozen ScopeNode arrays via buildScopePath()', () => {
    const path = buildScopePath({
      org: 'org-1',
      branch: 'branch-2',
      skipped: undefined,
      alsoSkipped: null,
    });
    expect(path).toEqual([
      { kind: 'org', id: 'org-1' },
      { kind: 'branch', id: 'branch-2' },
    ]);
    expect(Object.isFrozen(path)).toBe(true);
    expect(getScopeId({ tenantId: 'school-1', path }, 'branch')).toBe('branch-2');
    expect(() => buildScopePath({ org: '   ' })).toThrow();
  });

  it('wires global SessionGuard + @Public + @RequirePermission + memoized @CurrentIdentity end-to-end', async () => {
    let mapCalls = 0;

    const provider: AuthProvider<Role, Permission> = {
      name: 'header-session',
      authenticate(ctx) {
        const token = ctx.get('authorization');
        if (!token) return abstain('missing');
        if (token === 'Bearer teacher') {
          return okAuth<Role, Permission>({
            id: 'u-teacher',
            roles: ['teacher'],
            permissions: ['finance:read'],
            scope: {
              tenantId: 'school-1',
              path: buildScopePath({ org: 'org-1', branch: 'branch-a' }),
            },
          });
        }
        if (token === 'Bearer admin') {
          return okAuth<Role, Permission>({
            id: 'u-admin',
            roles: ['admin'],
            permissions: ['finance:read', 'finance:write'],
            scope: {
              tenantId: 'school-1',
              path: buildScopePath({ org: 'org-1', branch: 'branch-b' }),
            },
          });
        }
        return unauthenticated('invalid');
      },
    };

    const schoolAuth = createAuth<Role, Permission>({ provider });

    const {
      SessionGuard,
      RequirePermission,
      RequireRole,
      CurrentIdentity,
      CurrentScope,
      Public,
    } = createClassAuth(schoolAuth, {
      mapIdentity: (auth): SchoolIdentity => {
        mapCalls++;
        return {
          userId: auth.principal.id,
          schoolId: auth.scope?.tenantId ?? '',
          branchId: getScopeId(auth.scope, 'branch'),
          role: auth.roles[0] ?? 'teacher',
        };
      },
    });

    @Controller('/finance')
    class FinanceController {
      @Get('/public-ping')
      @Public()
      ping() {
        return { ok: true };
      }

      @Get('/summary')
      @RequirePermission('finance:read')
      summary(
        @CurrentIdentity() user: SchoolIdentity,
        @CurrentIdentity() userAgain: SchoolIdentity,
        @CurrentScope() scope: { tenantId: string },
      ) {
        return {
          sameRef: user === userAgain,
          user,
          tenantId: scope.tenantId,
        };
      }

      @Get('/admin-only')
      @RequireRole('admin')
      adminOnly(@CurrentIdentity() user: SchoolIdentity) {
        return { admin: user.userId };
      }
    }

    @Module({ controllers: [FinanceController] })
    class FinanceModule {}

    const app = createApp({ router: createRouter() });
    app.use(async (ctx, next) => {
      try {
        await next();
      } catch (err) {
        const status =
          typeof err === 'object' && err !== null && typeof (err as { status?: unknown }).status === 'number'
            ? (err as { status: number }).status
            : 500;
        ctx.json({ status }, status);
      }
    });
    registerModule(app, FinanceModule, {
      prefix: '/api',
      guards: [SessionGuard],
    });

    const handler = toFetchHandler(app);

    const publicRes = await handler(new Request('http://localhost/api/finance/public-ping'));
    expect(publicRes.status).toBe(200);
    expect(await publicRes.json()).toEqual({ ok: true });

    const anonRes = await handler(new Request('http://localhost/api/finance/summary'));
    expect(anonRes.status).toBe(401);

    const teacherSummary = await handler(
      new Request('http://localhost/api/finance/summary', {
        headers: { authorization: 'Bearer teacher' },
      }),
    );
    expect(teacherSummary.status).toBe(200);
    expect(await teacherSummary.json()).toEqual({
      sameRef: true,
      user: {
        userId: 'u-teacher',
        schoolId: 'school-1',
        branchId: 'branch-a',
        role: 'teacher',
      },
      tenantId: 'school-1',
    });
    expect(mapCalls).toBe(1);

    const teacherAdminDenied = await handler(
      new Request('http://localhost/api/finance/admin-only', {
        headers: { authorization: 'Bearer teacher' },
      }),
    );
    expect(teacherAdminDenied.status).toBe(403);

    const adminAllowed = await handler(
      new Request('http://localhost/api/finance/admin-only', {
        headers: { authorization: 'Bearer admin' },
      }),
    );
    expect(adminAllowed.status).toBe(200);
    expect(await adminAllowed.json()).toEqual({ admin: 'u-admin' });
  });
});
