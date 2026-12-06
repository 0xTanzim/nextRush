import type { Context, RouteHandler } from '@nextrush/types';
import { compose } from '@nextrush/core';
import { describe, expect, it, vi } from 'vitest';
import { createRoutesMiddleware } from '../dispatch';
import { createNode, type HandlerEntry, type StaticRouteMap } from '../segment-trie';
import { createRouterState, resolveRouterOptions } from '../state';
import { compileExecutor } from '../segment-trie';
import { createRouter, type Router } from '../router';

function createCtx(overrides: Partial<Context> = {}): Context {
  let stored: () => Promise<void> = () => Promise.resolve();
  return {
    method: 'GET',
    path: '/',
    params: {},
    query: {},
    body: undefined,
    headers: {},
    status: 200,
    state: {},
    responded: false,
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    set: vi.fn(),
    get: vi.fn(),
    setNext: (fn: () => Promise<void>) => {
      stored = fn;
    },
    next: () => stored(),
    raw: { req: {}, res: {} },
    ...overrides,
  } as unknown as Context;
}

const run = (router: Router, ctx: Context): Promise<void> =>
  router.routes()(ctx, async () => {});

const settle = (p: Promise<unknown>): Promise<unknown> => p.then((v) => v, (e) => e);

describe('NF-1 §2.1: dispatch forwards without an extra async frame', () => {
  it('createRoutesMiddleware returns the executor promise directly (identity)', () => {
    const sentinel = Promise.resolve();
    const entry: HandlerEntry = {
      middleware: [],
      executor: () => sentinel,
      handler: (() => {}) as RouteHandler,
      autoHead: false,
    };
    const staticRoutes: StaticRouteMap = new Map();
    const state = createRouterState(
      createNode(''),
      resolveRouterOptions({}),
      staticRoutes,
      [],
      []
    );
    state.staticGet?.set('/', entry);
    const mw = createRoutesMiddleware(false, false, staticRoutes, state);

    const returned = mw(createCtx());

    expect(returned).toBe(sentinel);
  });

  it('the len === 0 executor settles a handler promise and returns a promise', async () => {
    const rows = [{ id: 1 }];
    const p = Promise.resolve(rows as unknown as void);
    const json = vi.fn();
    const exec = compileExecutor((() => p) as RouteHandler, []);
    const ctx = createCtx({ json });

    await exec(ctx);

    expect(json).toHaveBeenCalledWith(rows);
  });

  it('a matched synchronous handler still produces a byte-identical response', async () => {
    const router = createRouter();
    router.get('/', ((ctx: Context) => {
      ctx.json({ ok: true });
    }) as RouteHandler);

    const ctx = createCtx();
    await run(router, ctx);

    expect(ctx.json).toHaveBeenCalledWith({ ok: true });
    expect(ctx.status).toBe(200);
  });
});

describe('NF-1 §2.2: a synchronous throw becomes a rejected promise', () => {
  it('the executor never throws synchronously out of dispatch', async () => {
    const exec = compileExecutor((() => {
      throw new Error('sync boom');
    }) as RouteHandler, []);

    let returned: Promise<void> | undefined;
    expect(() => {
      returned = exec(createCtx());
    }).not.toThrow();
    await expect(returned).rejects.toThrow('sync boom');
  });

  it('a synchronous throw reaching the composer still rejects (reaches error handler)', async () => {
    const router = createRouter();
    router.get('/error', (() => {
      throw new Error('kaboom');
    }) as RouteHandler);

    const stack = compose([router.routes()]);
    await expect(stack(createCtx({ path: '/error' }), async () => {})).rejects.toThrow('kaboom');
  });
});

describe('NF-1 §2.3: async / returned-promise rejections propagate', () => {
  it('an async handler rejection propagates', async () => {
    const exec = compileExecutor((async () => {
      throw new Error('async boom');
    }) as RouteHandler, []);
    await expect(exec(createCtx())).rejects.toThrow('async boom');
  });

  it('a handler returning a rejected promise propagates', async () => {
    const exec = compileExecutor((() =>
      Promise.reject(new Error('rejected promise'))) as RouteHandler, []);
    await expect(exec(createCtx())).rejects.toThrow('rejected promise');
  });
});

describe('NF-1 §2.4: a thenable handler return is adopted (not dropped)', () => {
  it('awaits a non-Promise thenable so its async work completes', async () => {
    let sideEffectRan = false;
    const thenable = {
      then(resolve: (v?: unknown) => void): void {
        setTimeout(() => {
          sideEffectRan = true;
          resolve();
        }, 5);
      },
    };
    const exec = compileExecutor((() => thenable) as unknown as RouteHandler, []);

    await exec(createCtx());

    expect(sideEffectRan).toBe(true);
  });
});

describe('NF-1 §2.5: a non-Error throw is wrapped as Error(String(thrown))', () => {
  it.each([
    ['a string', 'string-error', 'string-error'],
    ['a number', 42, '42'],
    ['null', null, 'null'],
    ['undefined', undefined, 'undefined'],
  ])('wraps %s', async (_label, thrown, expectedMessage) => {
    const exec = compileExecutor((() => {
      throw thrown;
    }) as RouteHandler, []);

    const err = await settle(exec(createCtx()));

    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe(expectedMessage);
  });
});

describe('NF-1 §2.6: a miss sets 404 and forwards next()', () => {
  it('a known-path/unregistered-method miss becomes 405 with Allow via allowedMethods', async () => {
    const router = createRouter();
    router.get('/users', ((ctx: Context) => ctx.json([])) as RouteHandler);

    const ctx = createCtx({ method: 'POST', path: '/users' });
    await router.routes()(ctx, () => router.allowedMethods()(ctx, async () => {}));

    expect(ctx.status).toBe(405);
    expect(ctx.set).toHaveBeenCalledWith('Allow', expect.stringContaining('GET'));
  });

  it('a total miss with no next resolves and leaves 404', async () => {
    const router = createRouter();
    router.get('/users', (() => {}) as RouteHandler);

    const ctx = createCtx({ method: 'GET', path: '/nope' });
    await expect(router.routes()(ctx)).resolves.toBeUndefined();
    expect(ctx.status).toBe(404);
  });
});

describe('NF-1 §2.7: setNext(NOOP_NEXT) terminates the chain at the handler', () => {
  it('a route handler calling ctx.next() does NOT advance into app middleware after the router', async () => {
    const router = createRouter();
    let handlerNextResolved = false;
    router.get('/', (async (ctx: Context) => {
      await ctx.next();
      handlerNextResolved = true;
    }) as RouteHandler);

    const appMw = vi.fn(async (_ctx: Context, next: () => Promise<void>) => {
      await next();
    });

    const stack = compose([router.routes(), appMw]);
    await stack(createCtx(), async () => {});

    expect(appMw).not.toHaveBeenCalled();
    expect(handlerNextResolved).toBe(true);
  });
});

describe('NF-1 §2.8: the len >= 1 executor path is unchanged', () => {
  it('preserves onion ordering across a 5-layer ctx.next() chain', async () => {
    const router = createRouter();
    const order: string[] = [];
    const layer = (n: number) =>
      (async (ctx: Context) => {
        order.push(`${n}-before`);
        await ctx.next();
        order.push(`${n}-after`);
      }) as never;

    router.get(
      '/',
      layer(1),
      layer(2),
      layer(3),
      layer(4),
      layer(5),
      (async () => {
        order.push('handler');
      }) as RouteHandler
    );

    await run(router, createCtx());

    expect(order).toEqual([
      '1-before',
      '2-before',
      '3-before',
      '4-before',
      '5-before',
      'handler',
      '5-after',
      '4-after',
      '3-after',
      '2-after',
      '1-after',
    ]);
  });

  it('still rejects when a layer calls next() more than once', async () => {
    const router = createRouter();
    router.get(
      '/',
      (async (_ctx: Context, next: () => Promise<void>) => {
        await next();
        await next();
      }) as never,
      (async () => {}) as RouteHandler
    );

    await expect(run(router, createCtx())).rejects.toThrow('next() called multiple times');
  });
});
