/**
 * @nextrush/core — Wave 3 `[SKIP_ON_BODYLESS]` pipeline split contract.
 *
 * Verifies that marking middlewares (like `bodyParser()`) with
 * `Symbol.for('nextrush.skipOnBodyless')` lets `app.callback()` pre-compile
 * a separate `bodylessRunner` for `GET`/`HEAD`/`OPTIONS`/`TRACE` (including
 * `ROUTER_DIRECT_DISPATCH` when the mounted router is the sole remaining middleware),
 * while body-bearing requests (`POST`/`DELETE`) run the full middleware stack.
 */

import { RESOLVED_PROMISE, type Context, type HttpMethod, type Middleware } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../application';
import { createMockContext } from './_shared/create-mock-context';

const SKIP_ON_BODYLESS = Symbol.for('nextrush.skipOnBodyless');
const ROUTER_DIRECT_DISPATCH = Symbol.for('nextrush.directRouterDispatch');

function makeRouterPlugin(onHit: (ctx: Context) => void) {
  const routesFn = Object.assign(
    (ctx: Context): Promise<void> => {
      onHit(ctx);
      return RESOLVED_PROMISE;
    },
    { [ROUTER_DIRECT_DISPATCH]: true }
  );
  return {
    install() {},
    routes: (): Middleware => routesFn as unknown as Middleware,
  };
}

describe('Wave 3: SKIP_ON_BODYLESS pre-compiled pipeline split', () => {
  it('skips tagged body-parser middleware on GET/HEAD/OPTIONS/TRACE while preserving execution on POST/DELETE', async () => {
    const parserCalls: string[] = [];
    const fakeParser = Object.assign(
      async (ctx: Context, next: () => Promise<void>) => {
        parserCalls.push(ctx.path);
        await next();
      },
      { [SKIP_ON_BODYLESS]: true }
    );

    const loggerCalls: HttpMethod[] = [];
    const router = makeRouterPlugin((ctx) => {
      ctx.json({ method: ctx.method, path: ctx.path });
    });

    const app = createApp();
    app.use(async (ctx, next) => {
      loggerCalls.push(ctx.method);
      await next();
    });
    app.use(fakeParser);
    app.route('/', router);
    await app.ready();

    const handle = app.callback();

    for (const method of ['GET', 'HEAD', 'OPTIONS', 'TRACE'] as const) {
      const ctx = createMockContext({ method, path: '/hello' });
      await handle(ctx);
    }
    expect(parserCalls).toEqual([]);
    expect(loggerCalls).toEqual(['GET', 'HEAD', 'OPTIONS', 'TRACE']);

    const postCtx = createMockContext({ method: 'POST', path: '/items' });
    await handle(postCtx);
    const delCtx = createMockContext({ method: 'DELETE', path: '/items/1' });
    await handle(delCtx);

    expect(parserCalls).toEqual(['/items', '/items/1']);
    expect(loggerCalls).toEqual(['GET', 'HEAD', 'OPTIONS', 'TRACE', 'POST', 'DELETE']);
  });

  it('activates ROUTER_DIRECT_DISPATCH synchronously on GET/HEAD when only SKIP_ON_BODYLESS middleware sits in front of the root router', async () => {
    const parserSpy = vi.fn(async (_ctx: Context, next: () => Promise<void>) => next());
    const taggedParser = Object.assign(parserSpy, { [SKIP_ON_BODYLESS]: true });

    const router = makeRouterPlugin((ctx) => {
      ctx.json({ fast: ctx.method });
    });

    const app = createApp();
    app.use(taggedParser);
    app.route('/', router);
    await app.ready();

    const handle = app.callback();

    const getCtx = createMockContext({ method: 'GET', path: '/fast' });
    const getResult = handle(getCtx);
    expect(getResult).toBe(RESOLVED_PROMISE);
    expect(getCtx.json).toHaveBeenCalledWith({ fast: 'GET' });
    expect(parserSpy).not.toHaveBeenCalled();

    const postCtx = createMockContext({ method: 'POST', path: '/fast' });
    await handle(postCtx);
    expect(parserSpy).toHaveBeenCalledTimes(1);
    expect(postCtx.json).toHaveBeenCalledWith({ fast: 'POST' });
  });
});
