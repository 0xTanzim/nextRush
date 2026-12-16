import { describe, expect, it, vi } from 'vitest';
import type { Context, Middleware, RouteHandler } from '@nextrush/types';
import { createRouter } from '../router';

const noop: RouteHandler = async () => {};

function executorCtx(path: string): Context {
  let nextFn: () => Promise<void> = () => Promise.resolve();
  return {
    method: 'GET',
    path,
    params: {},
    status: 200,
    responded: false,
    state: {},
    setNext: (fn: () => Promise<void>) => {
      nextFn = fn;
    },
    next: () => nextFn(),
    json: vi.fn(),
  } as unknown as Context;
}

describe('Router.match attaches router middleware and routes() dispatches matched routes', () => {
  it('attaches routerMiddleware on the param walk and dispatches through routes()', async () => {
    const router = createRouter();
    const routerMiddleware: Middleware = async (_ctx, next) => next?.();
    router.use(routerMiddleware);
    router.get('/users/:id', noop);

    const match = router.match('GET', '/users/42');

    expect(match).not.toBeNull();
    expect(match?.handler).toBe(noop);
    expect(match?.params).toEqual({ id: '42' });
    expect(match?.middleware).toContain(routerMiddleware);
    const dispatch = router.routes();
    await expect(dispatch(executorCtx('/users/42'), async () => undefined)).resolves.toBeUndefined();
  });

  it('attaches routerMiddleware on the static fast path and dispatches through routes()', async () => {
    const router = createRouter();
    const routerMiddleware: Middleware = async (_ctx, next) => next?.();
    router.use(routerMiddleware);
    router.get('/s', noop);

    const match = router.match('GET', '/s');

    expect(match?.handler).toBe(noop);
    expect(match?.middleware).toContain(routerMiddleware);
    const dispatch = router.routes();
    await expect(dispatch(executorCtx('/s'), async () => undefined)).resolves.toBeUndefined();
  });

  it('Router.match attaches the SAME routerMiddleware array on every match (attached once, not rebuilt)', () => {
    const mw: Middleware = async (_ctx, next) => next?.();
    const router = createRouter();
    router.use(mw);
    router.get('/x', noop);
    router.get('/y/:id', noop);

    const m1 = router.match('GET', '/x');
    const m2 = router.match('GET', '/y/7');

    expect(m1?.middleware).toBe(m2?.middleware);
    expect(m1?.middleware).toContain(mw);
  });
});
