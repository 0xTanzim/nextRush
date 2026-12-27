import type { RouteHandler } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { NEXTRUSH_ERROR_BRAND } from '@nextrush/errors/structured';
import {
  INSPECT_PROVIDER,
  MIDDLEWARE_META,
  ROUTE_METADATA,
} from '@nextrush/stage-meta';
import { Router, createRouter } from '../index';
import { doctorRouter, explainRoute, inspectRouter } from '../ax';

const noopHandler: RouteHandler = (ctx) => {
  ctx.send('ok');
};

describe('Wave 1 — @nextrush/router AX & RouterError', () => {
  it('brands all router errors with NEXTRUSH_ERROR_BRAND and serializes to nextrush.error.v1', () => {
    const router = createRouter();
    router.get('/users/:id', noopHandler);

    let caughtConflict: unknown;
    try {
      router.get('/users/:id', noopHandler);
    } catch (err) {
      caughtConflict = err;
    }

    expect(caughtConflict).toBeInstanceOf(Error);
    const conflictErr = caughtConflict as Record<symbol | string, unknown> & {
      toJSON?: () => Record<string, unknown>;
    };
    expect(conflictErr[NEXTRUSH_ERROR_BRAND]).toBe(true);
    expect(conflictErr.code).toBe('NR_RTR_ROUTE_CONFLICT');
    expect(typeof conflictErr.fix).toBe('string');
    expect(conflictErr.toJSON?.()).toMatchObject({
      schema: 'nextrush.error.v1',
      code: 'NR_RTR_ROUTE_CONFLICT',
      status: 500,
    });

    let caughtTypeErr: unknown;
    try {
      router.mount('/bad', 'not-a-router' as unknown as Router);
    } catch (err) {
      caughtTypeErr = err;
    }

    expect(caughtTypeErr).toBeInstanceOf(TypeError);
    const typeErr = caughtTypeErr as Record<symbol | string, unknown> & {
      toJSON?: () => Record<string, unknown>;
    };
    expect(typeErr[NEXTRUSH_ERROR_BRAND]).toBe(true);
    expect(typeErr.toJSON?.()).toMatchObject({
      schema: 'nextrush.error.v1',
      error: 'TypeError',
    });
  });

  it('captures cold mounts, nested groups, middleware meta, and ROUTE_METADATA before copyRoutes()', () => {
    const authMw = Object.assign(
      async (_ctx: unknown, next: () => Promise<void>) => {
        await next();
      },
      {
        [MIDDLEWARE_META]: {
          name: 'jwtAuth',
          category: 'auth',
        },
      }
    );

    const v1Users = createRouter();
    v1Users.use(authMw);
    v1Users.get(
      '/',
      {
        [ROUTE_METADATA]: {
          summary: 'List users',
          tags: ['users'],
        },
      },
      (ctx) => {
        ctx.json([]);
      }
    );

    const api = createRouter();
    api.mount('/users', v1Users);

    const root = createRouter();
    root.group('/api/v1', [authMw], (g) => {
      g.get('/health', noopHandler);
    });
    root.mount('/api/v1', api);

    const inspection = inspectRouter(root);
    expect(inspection.schema).toBe('nextrush.router.ax.v1');
    expect(inspection.mounts).toHaveLength(1);
    expect(inspection.mounts[0]).toMatchObject({
      prefix: '/api/v1',
      state: 'declared',
    });
    expect(inspection.groups).toHaveLength(1);
    expect(inspection.groups[0]).toMatchObject({
      prefix: '/api/v1',
      middlewareCount: 1,
      state: 'declared',
    });

    const userRoute = inspection.routes.find((r) => r.path === '/api/v1/users');
    expect(userRoute).toBeDefined();
    expect(userRoute?.mountPrefix).toBe('/api/v1/users');
    const explained = explainRoute(root, 'GET', '/api/v1/users') as {
      matchedRoute?: { mountPrefix?: string };
    };
    expect(explained.matchedRoute?.mountPrefix).toBe('/api/v1/users');
    expect(userRoute?.state).toBe('declared');
    expect(userRoute?.metadata).toMatchObject({ summary: 'List users' });
    expect(userRoute?.middleware.some((m) => m.name === 'jwtAuth' && m.state === 'declared')).toBe(true);

    const provider = (root as unknown as Record<symbol, unknown>)[INSPECT_PROVIDER];
    expect(typeof provider).toBe('function');

    root.reset();
    const afterReset = inspectRouter(root);
    expect(afterReset.routes).toHaveLength(0);
    expect(afterReset.mounts).toHaveLength(0);
    expect(afterReset.groups).toHaveLength(0);
  });

  it('explains 404/405/double-prefix/trailing-slash/case-mismatch and shadowed routes deterministically', () => {
    const router = createRouter({ caseSensitive: true, strict: true });
    router.get('/api/users', noopHandler);
    router.get('/items/*', noopHandler);
    router.get('/items/special', noopHandler);

    const matched = explainRoute(router, 'GET', '/api/users');
    expect(matched.schema).toBe('nextrush.explain.v1');
    expect(matched.matched).toBe(true);
    expect(matched.reason).toBe('MATCHED');

    const methodNotAllowed = explainRoute(router, 'POST', '/api/users');
    expect(methodNotAllowed.matched).toBe(false);
    expect(methodNotAllowed.reason).toBe('METHOD_NOT_ALLOWED');
    expect(methodNotAllowed.allowedMethods).toContain('GET');

    const caseMismatch = explainRoute(router, 'GET', '/api/Users');
    expect(caseMismatch.matched).toBe(false);
    expect(caseMismatch.reason).toBe('CASE_MISMATCH');

    const doublePrefix = explainRoute(router, 'GET', '/api/api/users');
    expect(doublePrefix.matched).toBe(false);
    expect(doublePrefix.reason).toBe('DOUBLE_PREFIX_SUSPECT');

    const notMounted = explainRoute(router, 'GET', '/users');
    expect(notMounted.matched).toBe(false);
    expect(notMounted.reason).toBe('PREFIX_NOT_MOUNTED');

    const unknown = explainRoute(router, 'GET', '/completely-unrelated');
    expect(unknown.matched).toBe(false);
    expect(unknown.reason).toBe('NO_ROUTE');

    const report = doctorRouter(router);
    expect(report.schema).toBe('nextrush.doctor.v1');
    expect(report.checks.some((c) => c.code === 'NR_RTR_SHADOWED_ROUTE')).toBe(true);
  });

  it('detects DOUBLE_PREFIX_SUSPECT when a mounted child router repeats its mount prefix', () => {
    const child = createRouter();
    child.get('/users/list', (ctx) => ctx.json({ ok: true }));
    const root = createRouter();
    root.mount('/users', child);

    const res = explainRoute(root, 'GET', '/users/list');
    expect(res.matched).toBe(false);
    expect(res.reason).toBe('DOUBLE_PREFIX_SUSPECT');
    expect(res.candidates).toContain('GET /users/users/list');
  });

  it('detects DOUBLE_PREFIX_SUSPECT on parameterized mounted routes like /api/api/users/42', () => {
    const child = createRouter();
    child.get('/users/:id', (ctx) => ctx.json({ id: ctx.params.id }));
    const root = createRouter();
    root.mount('/api', child);

    const res = explainRoute(root, 'GET', '/api/api/users/42');
    expect(res.matched).toBe(false);
    expect(res.reason).toBe('DOUBLE_PREFIX_SUSPECT');
    expect(res.candidates).toContain('GET /api/users/:id');
  });
});
