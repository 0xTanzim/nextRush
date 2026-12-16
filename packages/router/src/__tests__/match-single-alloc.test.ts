import { describe, expect, it, vi } from 'vitest';
import type { Context, Middleware, RouteHandler } from '@nextrush/types';
import { createRouter } from '../router';

const noop: RouteHandler = async () => {};

function executorCtx(path: string): Context {
  return {
    method: 'GET',
    path,
    params: {},
    status: 200,
    responded: false,
    state: {},
    setNext: () => undefined,
    json: vi.fn(),
  } as unknown as Context;
}

describe('Router.match attaches router middleware and a working lazy executor', () => {
  it('attaches routerMiddleware and compiles the executor on the param walk', async () => {
    const router = createRouter();
    const routerMiddleware: Middleware = async (_ctx, next) => next?.();
    router.use(routerMiddleware);
    router.get('/users/:id', noop);

    const match = router.match('GET', '/users/42');

    expect(match).not.toBeNull();
    expect(match?.handler).toBe(noop);
    expect(match?.executor).toBeDefined();
    expect(match?.params).toEqual({ id: '42' });
    expect(match?.middleware).toContain(routerMiddleware);
    await expect(match!.executor!(executorCtx('/users/42'))).resolves.toBeUndefined();
  });

  it('attaches routerMiddleware on the static fast path too', async () => {
    const router = createRouter();
    const routerMiddleware: Middleware = async (_ctx, next) => next?.();
    router.use(routerMiddleware);
    router.get('/s', noop);

    const match = router.match('GET', '/s');

    expect(match?.handler).toBe(noop);
    expect(match?.middleware).toContain(routerMiddleware);
    expect(match?.executor).toBeDefined();
    await expect(match!.executor!(executorCtx('/s'))).resolves.toBeUndefined();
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
