import type { Context, RouteHandler } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { createRouter } from '../router';

describe('RT-1: reset() clears the introspection registry', () => {
  it('compileRoutes() is empty after reset()', () => {
    const router = createRouter();
    router.get('/users', vi.fn<RouteHandler>());
    router.get('/users/:id', vi.fn<RouteHandler>());
    expect(router.compileRoutes().length).toBeGreaterThan(0);

    router.reset();
    expect(router.compileRoutes()).toHaveLength(0);
  });
});

describe('RT-5: param-name conflict throws at registration', () => {
  it('throws when the same position uses two different param names', () => {
    const router = createRouter();
    router.get('/users/:id', vi.fn<RouteHandler>());
    expect(() => router.get('/users/:userId/posts', vi.fn<RouteHandler>())).toThrow(/param/i);
  });

  it('does not throw when the param name is consistent', () => {
    const router = createRouter();
    router.get('/users/:id', vi.fn<RouteHandler>());
    router.get('/users/:id/posts', vi.fn<RouteHandler>());
    expect(router.match('GET', '/users/7/posts')?.params).toEqual({ id: '7' });
  });
});

describe('RT-7: routes() is idempotent w.r.t. router middleware sealing', () => {
  it('runs router-level middleware exactly once even if routes() is called twice', async () => {
    const router = createRouter();
    const calls = { n: 0 };
    router.use(async (_ctx: Context, next) => {
      calls.n++;
      await next();
    });
    router.get('/x', (ctx: Context) => {
      ctx.body = 'ok';
    });

    const dispatch = router.routes();
    router.routes();

    let nextFn: () => Promise<void> = () => Promise.resolve();
    const ctx = {
      method: 'GET',
      path: '/x',
      params: {},
      body: undefined,
      status: 200,
      responded: false,
      state: {},
      setNext: (fn: () => Promise<void>) => {
        nextFn = fn;
      },
      next: () => nextFn(),
      json: vi.fn(),
    } as unknown as Context;
    await dispatch(ctx, async () => undefined);
    expect(calls.n).toBe(1);
  });
});
