import { describe, expect, it, vi } from 'vitest';
import { StageKind } from '@nextrush/stage-meta';
import type { CompiledMatcher, CompiledRouteIR, Context, HttpMethod } from '@nextrush/types';
import {
  buildCompiledDispatchPlan,
  guardOwnsRoute,
  type GlobalStackModel,
} from '../compiler/dispatch-plan';
import type { MountOwnershipAssignment } from '../compiler/mount-ownership';

function makeContext(method: HttpMethod, path: string): Context {
  const ctx = {
    method,
    path,
    originalPath: path,
    status: 200,
    responded: false,
    params: Object.create(null) as Record<string, string>,
  } as unknown as Context;
  return ctx;
}

function makeRoute(id: number, method: HttpMethod, pattern: string, mountPrefix?: string): CompiledRouteIR {
  return {
    id,
    method,
    pattern,
    mountPrefix,
    handler: async () => {},
    middlewares: [],
    stages: [],
  } as unknown as CompiledRouteIR;
}

describe('compiled dispatch plan resolve-once and canonical restoration', () => {
  it('resolves a dynamic route once across multiple non-matching guard segments before terminal dispatch', async () => {
    const adminRoute = makeRoute(2, 'GET', '/admin/:id', '/admin');
    const billingRoute = makeRoute(3, 'GET', '/billing/:id', '/billing');
    const publicRoute = makeRoute(4, 'GET', '/items/:id', '/items');

    const executed: string[] = [];
    const matchRouteId = vi.fn((method: HttpMethod, path: string, ctx: Context) => {
      if (method === 'GET' && path.startsWith('/items/')) {
        (ctx as { params: Record<string, string> }).params = { id: path.slice('/items/'.length) };
        return 4;
      }
      if (method === 'GET' && path.startsWith('/admin/')) {
        (ctx as { params: Record<string, string> }).params = { id: path.slice('/admin/'.length) };
        return 2;
      }
      if (method === 'GET' && path.startsWith('/billing/')) {
        (ctx as { params: Record<string, string> }).params = { id: path.slice('/billing/'.length) };
        return 3;
      }
      return -1;
    });

    const matcher: CompiledMatcher = {
      hasUnsafeStaticKey: false,
      match: () => null,
      matchRouteId,
      findAllowed: () => ({ allowed: [], allowHeader: '' }),
    };

    const adminAssignment: MountOwnershipAssignment = {
      spec: { index: 0, prefixes: ['/admin'] },
      patterns: undefined,
      routeIds: new Set([2]),
    };
    const billingAssignment: MountOwnershipAssignment = {
      spec: { index: 1, prefixes: ['/billing'] },
      patterns: undefined,
      routeIds: new Set([3]),
    };

    const stackModel: GlobalStackModel = {
      guardSegments: [
        {
          assignment: adminAssignment,
          preStages: [
            {
              kind: StageKind.ONION,
              name: 'mw',
              fn: async (_ctx, next) => {
                executed.push('guard:admin');
                await next();
              },
            },
          ],
        },
        {
          assignment: billingAssignment,
          preStages: [
            {
              kind: StageKind.ONION,
              name: 'mw',
              fn: async (_ctx, next) => {
                executed.push('guard:billing');
                await next();
              },
            },
          ],
        },
      ],
      rootPreStages: [],
      postStages: [],
      fallbackStages: [],
      hasGlobalFallback: false,
    };

    const entries = [adminRoute, billingRoute, publicRoute].map((compiled) => ({
      compiled,
      directHandlerOnly: false,
      fullSlotExec: async () => {
        executed.push(`full:${compiled.pattern}`);
      },
      baseSlotExec: async (ctx: Context) => {
        executed.push(`base:${compiled.pattern}:${ctx.params.id}`);
      },
    }));

    const plan = buildCompiledDispatchPlan({
      entries,
      matcher,
      stackModel,
      warnDoubleResponse: false,
      attachError: (p) => p,
    });

    const ctx = makeContext('GET', '/items/42');
    await plan.dispatchRaw(ctx);

    expect(executed).toEqual(['guard:admin', 'guard:billing', 'base:/items/:id:42']);
    expect(matchRouteId).toHaveBeenCalledTimes(1);
  });

  it('restores _canonicalValuePath and _canonicalForPath when a guard misses', async () => {
    const adminRoute = makeRoute(2, 'GET', '/admin/:id', '/admin');
    const publicRoute = makeRoute(3, 'GET', '/users/:id', '/users');

    let observedBetweenGuards: {
      valuePath?: string;
      forPath?: string;
      path: string;
    } | null = null;

    const matcher: CompiledMatcher = {
      hasUnsafeStaticKey: false,
      match: () => null,
      matchRouteId: (_method, _path, ctx) => {
        const carrier = ctx as Context & {
          _canonicalValuePath?: string;
          _canonicalForPath?: string;
        };
        carrier._canonicalValuePath = '/Users/Alice';
        carrier._canonicalForPath = '/users/alice';
        (ctx as { path: string }).path = '/users/alice';
        (ctx as { params: Record<string, string> }).params = { id: 'Alice' };
        return 3;
      },
      findAllowed: () => ({ allowed: [], allowHeader: '' }),
    };

    const stackModel: GlobalStackModel = {
      guardSegments: [
        {
          assignment: {
            spec: { index: 0, prefixes: ['/admin'] },
            patterns: undefined,
            routeIds: new Set([2]),
          },
          preStages: [
            {
              kind: StageKind.ONION,
              name: 'mw',
              fn: async (_ctx, next) => {
                await next();
              },
            },
          ],
        },
        {
          assignment: {
            spec: { index: 1, prefixes: ['/billing'] },
            patterns: undefined,
            routeIds: new Set([99]),
          },
          preStages: [
            {
              kind: StageKind.ONION,
              name: 'mw',
              fn: async (ctx, next) => {
                const carrier = ctx as Context & {
                  _canonicalValuePath?: string;
                  _canonicalForPath?: string;
                };
                observedBetweenGuards = {
                  valuePath: carrier._canonicalValuePath,
                  forPath: carrier._canonicalForPath,
                  path: ctx.path,
                };
                await next();
              },
            },
          ],
        },
      ],
      rootPreStages: [],
      postStages: [],
      fallbackStages: [],
      hasGlobalFallback: false,
    };

    const entries = [adminRoute, publicRoute].map((compiled) => ({
      compiled,
      directHandlerOnly: false,
      fullSlotExec: async () => {},
      baseSlotExec: async () => {},
    }));

    const plan = buildCompiledDispatchPlan({
      entries,
      matcher,
      stackModel,
      warnDoubleResponse: false,
      attachError: (p) => p,
    });

    const ctx = makeContext('GET', '/Users/Alice');
    const carrier = ctx as Context & {
      _canonicalValuePath?: string;
      _canonicalForPath?: string;
    };
    carrier._canonicalValuePath = '/Users/Original';
    carrier._canonicalForPath = '/users/original';

    await plan.dispatchRaw(ctx);

    expect(observedBetweenGuards).toEqual({
      valuePath: '/Users/Original',
      forPath: '/users/original',
      path: '/Users/Alice',
    });
  });

  it('re-matches when a guard middleware mutates ctx.path or ctx.method', async () => {
    const adminRoute = makeRoute(2, 'GET', '/admin/:id', '/admin');
    const targetRoute = makeRoute(3, 'POST', '/rewritten/:id', '/rewritten');
    const executed: string[] = [];

    const matchRouteId = vi.fn((method: HttpMethod, path: string, ctx: Context) => {
      if (method === 'POST' && path.startsWith('/rewritten/')) {
        (ctx as { params: Record<string, string> }).params = {
          id: path.slice('/rewritten/'.length),
        };
        return 3;
      }
      if (method === 'GET' && path.startsWith('/items/')) {
        (ctx as { params: Record<string, string> }).params = { id: path.slice('/items/'.length) };
        return 4;
      }
      return -1;
    });

    const itemRoute = makeRoute(4, 'GET', '/items/:id', '/items');

    const matcher: CompiledMatcher = {
      hasUnsafeStaticKey: false,
      match: () => null,
      matchRouteId,
      findAllowed: () => ({ allowed: [], allowHeader: '' }),
    };

    const stackModel: GlobalStackModel = {
      guardSegments: [
        {
          assignment: {
            spec: { index: 0, prefixes: ['/admin'] },
            patterns: undefined,
            routeIds: new Set([2]),
          },
          preStages: [
            {
              kind: StageKind.ONION,
              name: 'mw',
              fn: async (_ctx, next) => {
                await next();
              },
            },
          ],
        },
        {
          assignment: {
            spec: { index: 1, prefixes: ['/rewritten'] },
            patterns: undefined,
            routeIds: new Set([3]),
          },
          preStages: [
            {
              kind: StageKind.ONION,
              name: 'mw',
              fn: async (ctx, next) => {
                (ctx as { method: HttpMethod }).method = 'POST';
                (ctx as { path: string }).path = '/rewritten/99';
                await next();
              },
            },
          ],
        },
      ],
      rootPreStages: [],
      postStages: [],
      fallbackStages: [],
      hasGlobalFallback: false,
    };

    const entries = [adminRoute, targetRoute, itemRoute].map((compiled) => ({
      compiled,
      directHandlerOnly: false,
      fullSlotExec: async () => {},
      baseSlotExec: async (ctx: Context) => {
        executed.push(`${compiled.method}:${compiled.pattern}:${ctx.params.id}`);
      },
    }));

    const plan = buildCompiledDispatchPlan({
      entries,
      matcher,
      stackModel,
      warnDoubleResponse: false,
      attachError: (p) => p,
    });

    await plan.dispatchRaw(makeContext('GET', '/items/7'));

    expect(executed).toEqual(['POST:/rewritten/:id:99']);
    expect(matchRouteId).toHaveBeenCalledTimes(2);
  });

  it('keeps concurrent async multi-guard dispatches isolated', async () => {
    const adminRoute = makeRoute(2, 'GET', '/admin/:id', '/admin');
    const itemRoute = makeRoute(3, 'GET', '/items/:id', '/items');
    const results: string[] = [];

    const matcher: CompiledMatcher = {
      hasUnsafeStaticKey: false,
      match: () => null,
      matchRouteId: (_method, path, ctx) => {
        if (path.startsWith('/items/')) {
          (ctx as { params: Record<string, string> }).params = { id: path.slice('/items/'.length) };
          return 3;
        }
        return -1;
      },
      findAllowed: () => ({ allowed: [], allowHeader: '' }),
    };

    const stackModel: GlobalStackModel = {
      guardSegments: [
        {
          assignment: {
            spec: { index: 0, prefixes: ['/admin'] },
            patterns: undefined,
            routeIds: new Set([2]),
          },
          preStages: [
            {
              kind: StageKind.ONION,
              name: 'mw',
              fn: async (ctx, next) => {
                await new Promise((r) => setTimeout(r, ctx.path.endsWith('1') ? 15 : 1));
                await next();
              },
            },
          ],
        },
      ],
      rootPreStages: [],
      postStages: [],
      fallbackStages: [],
      hasGlobalFallback: false,
    };

    const entries = [adminRoute, itemRoute].map((compiled) => ({
      compiled,
      directHandlerOnly: false,
      fullSlotExec: async () => {},
      baseSlotExec: async (ctx: Context) => {
        results.push(`${ctx.path}:${ctx.params.id}`);
      },
    }));

    const plan = buildCompiledDispatchPlan({
      entries,
      matcher,
      stackModel,
      warnDoubleResponse: false,
      attachError: (p) => p,
    });

    await Promise.all([
      plan.dispatchRaw(makeContext('GET', '/items/1')),
      plan.dispatchRaw(makeContext('GET', '/items/2')),
    ]);

    expect(results.sort()).toEqual(['/items/1:1', '/items/2:2']);
  });

  it('matches mount prefixes case-insensitively in guardOwnsRoute without mutating prefixes', () => {
    const prefixes = ['/API/V1', '/Admin'];
    const assignment: MountOwnershipAssignment = {
      spec: { index: 0, prefixes },
      patterns: undefined,
      routeIds: new Set(),
    };
    const route = makeRoute(5, 'GET', '/api/v1/users', '/API/v1');

    expect(guardOwnsRoute(assignment, route)).toBe(true);
    expect(guardOwnsRoute(assignment, route)).toBe(true);
    expect(prefixes).toEqual(['/API/V1', '/Admin']);
  });

  it('uses numeric routeIds fast path when patterns and routeIds are in lockstep and falls back to mountPrefix when patterns is undefined', () => {
    const ownedRoute = makeRoute(2, 'GET', '/api/users', '/api');
    const otherRoute = makeRoute(3, 'GET', '/public/users', '/public');
    const patternSet = new Set(['GET /api/users']);
    const patternHasSpy = vi.spyOn(patternSet, 'has');

    const lockstepAssignment: MountOwnershipAssignment = {
      spec: { index: 0, prefixes: ['/api'] },
      patterns: patternSet,
      routeIds: new Set([2]),
    };

    expect(guardOwnsRoute(lockstepAssignment, ownedRoute)).toBe(true);
    expect(guardOwnsRoute(lockstepAssignment, otherRoute)).toBe(false);
    expect(patternHasSpy).not.toHaveBeenCalled();

    const fallbackAssignment: MountOwnershipAssignment = {
      spec: { index: 0, prefixes: ['/API'] },
      patterns: undefined,
      routeIds: new Set([99]),
    };
    expect(guardOwnsRoute(fallbackAssignment, ownedRoute)).toBe(true);
    expect(guardOwnsRoute(fallbackAssignment, otherRoute)).toBe(false);
  });
});
