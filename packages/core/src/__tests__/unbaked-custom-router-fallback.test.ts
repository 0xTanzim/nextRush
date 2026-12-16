import {
  SKIP_ON_BODYLESS,
  type Context,
  type HttpMethod,
  type Middleware,
  type Router,
  type TelemetryObserver,
} from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../application';
import { createMockContext } from './_shared/create-mock-context';

function unbakedRouter(routesMw: Middleware): Router {
  return { routes: () => routesMw } as unknown as Router;
}

function failingRoutesMw(hit: (ctx: Context) => void): Middleware {
  return (ctx) => {
    hit(ctx);
    if (ctx.path.endsWith('/fail')) {
      throw new Error('unbaked boom');
    }
    ctx.json({ ok: true });
    return Promise.resolve();
  };
}

describe('unbaked custom router fallback dispatch parity', () => {
  it('skips bodyless-marked middleware on GET while running it on POST across fetch and callback boundaries', async () => {
    const parserCalls: string[] = [];
    const parser: Middleware = async (ctx, next) => {
      parserCalls.push(`${ctx.method} ${ctx.path}`);
      await next();
    };
    (parser as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS] = true;

    const app = createApp({ router: unbakedRouter(failingRoutesMw(() => undefined)) });
    app.use(parser);
    await app.ready();

    const getRes = await app.fetch(new Request('http://localhost/ok', { method: 'GET' }));
    expect(getRes.status).toBe(200);
    expect(parserCalls).toEqual([]);

    const postRes = await app.fetch(new Request('http://localhost/ok', { method: 'POST' }));
    expect(postRes.status).toBe(200);
    expect(parserCalls).toEqual(['POST /ok']);

    const handle = app.callback();
    const callbacksBefore = parserCalls.length;
    await handle(createMockContext({ method: 'GET', path: '/ok' } as Partial<Context>));
    expect(parserCalls.length).toBe(callbacksBefore);
    await handle(createMockContext({ method: 'POST', path: '/ok' } as Partial<Context>));
    expect(parserCalls).toEqual(['POST /ok', 'POST /ok']);

    await app.close();
  });

  it('routes synchronous throws to the custom error handler on the fetch boundary', async () => {
    const app = createApp({ router: unbakedRouter(failingRoutesMw(() => undefined)) });
    app.setErrorHandler((err, ctx) => {
      ctx.status = 418;
      ctx.json({ error: err.message });
    });
    await app.ready();

    const fetchRes = await app.fetch(new Request('http://localhost/fail', { method: 'GET' }));
    expect(fetchRes.status).toBe(418);
    await expect(fetchRes.json()).resolves.toEqual({ error: 'unbaked boom' });

    await app.close();
  });

  it('routes synchronous throws to the custom error handler on the callback boundary', async () => {
    const app = createApp({ router: unbakedRouter(failingRoutesMw(() => undefined)) });
    app.setErrorHandler((err, ctx) => {
      ctx.status = 418;
      ctx.json({ error: err.message });
      (ctx as unknown as { responded: boolean }).responded = true;
    });
    await app.ready();

    const handle = app.callback();
    const ctx = createMockContext({ method: 'GET', path: '/fail' } as Partial<Context>);
    await handle(ctx);
    expect(ctx.status).toBe(418);
    expect(ctx.json).toHaveBeenCalledWith({ error: 'unbaked boom' });

    await app.close();
  });

  it('settles telemetry folding with the exact final status for success and handled failure', async () => {
    const onRequestStart = vi.fn(() => ({}));
    const onRequestEnd = vi.fn();
    const observer = { onRequestStart, onRequestEnd } as unknown as TelemetryObserver;

    const app = createApp({ router: unbakedRouter(failingRoutesMw(() => undefined)) });
    app.setTelemetryObserver(observer);
    app.setErrorHandler((err, ctx) => {
      ctx.status = 418;
      ctx.json({ error: err.message });
    });
    await app.ready();

    const okRes = await app.fetch(new Request('http://localhost/ok', { method: 'GET' }));
    expect(okRes.status).toBe(200);
    const failRes = await app.fetch(new Request('http://localhost/fail', { method: 'GET' }));
    expect(failRes.status).toBe(418);

    expect(onRequestStart).toHaveBeenCalledTimes(2);
    expect(onRequestEnd.mock.calls.map((call) => call[1])).toEqual([200, 418]);

    await app.close();
  });

  it('keeps an interleaved auth guard ahead of plugin routes mounted through app.route', async () => {
    const order: string[] = [];
    const plugin = {
      install() {},
      routes: (): Middleware =>
        (async (ctx: Context) => {
          order.push('handler');
          ctx.json({ secret: true });
        }) as Middleware,
    };

    const app = createApp();
    app.use(async (ctx: Context, next: () => Promise<void>) => {
      order.push('guard');
      const method = (ctx as unknown as { method: HttpMethod }).method;
      void method;
      const headers = (ctx as unknown as { headers?: Record<string, string> }).headers ?? {};
      const rawHeaders = (ctx as unknown as { get?: (name: string) => string | undefined }).get;
      const auth = headers['x-auth'] ?? rawHeaders?.call(ctx, 'x-auth');
      if (auth !== 'yes') {
        ctx.status = 401;
        ctx.json({ error: 'unauthorized' });
        return;
      }
      await next();
    });
    app.route('/', plugin);
    await app.ready();

    const handle = app.callback();

    const unauthCtx = createMockContext({ method: 'GET', path: '/secret' } as Partial<Context>);
    await handle(unauthCtx);
    expect(unauthCtx.status).toBe(401);
    expect(order).toEqual(['guard']);

    order.length = 0;
    const authCtx = createMockContext({
      method: 'GET',
      path: '/secret',
      headers: { 'x-auth': 'yes' },
    } as Partial<Context>);
    await handle(authCtx);
    expect(authCtx.status).toBe(200);
    expect(order).toEqual(['guard', 'handler']);

    await app.close();
  });

  it('finalizes telemetry exactly once without leaking carriers when an unbaked router throws under callback()', async () => {
    const ends: number[] = [];
    const customRouter = {
      routes: (): Middleware =>
        (async () => {
          throw new Error('unbaked boom');
        }) as Middleware,
    };
    const app = createApp({ router: customRouter as never });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: (_tok, status) => {
        ends.push(status);
      },
    });
    await app.ready();

    const handle = app.callback();
    const ctx = createMockContext({ method: 'GET', path: '/err' } as Partial<Context>);
    await handle(ctx);
    expect(ctx.status).toBe(500);
    expect(ends).toEqual([500]);

    await app.close();
  });
});
