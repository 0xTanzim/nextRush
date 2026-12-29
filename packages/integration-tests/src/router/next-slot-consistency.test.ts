import { appFetch } from '../_test-fetch';
import { createApp } from '@nextrush/core';
import type { Context, Middleware, RouteHandler } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createRouter } from '@nextrush/router';

const MULTIPLE_NEXT = 'next() called multiple times';

type RouteMode = 'none' | 'short-circuit' | 'calls-next';
type CallStyle = 'ctx.next()' | 'next param';

interface Outcome {
  readonly status: number;
  readonly second: string;
  readonly handlerRuns: number;
  readonly routeMwRuns: number;
}

async function run(
  userMw: number,
  routeMode: RouteMode,
  style: CallStyle,
  asyncUpstream: boolean
): Promise<Outcome> {
  const router = createRouter();
  let handlerRuns = 0;
  let routeMwRuns = 0;
  const handler: RouteHandler = (ctx: Context) => {
    handlerRuns += 1;
    ctx.json({ ok: true });
  };
  if (routeMode === 'none') {
    router.get('/', handler);
  } else {
    const routeMw: Middleware =
      routeMode === 'short-circuit'
        ? async (ctx: Context) => {
            routeMwRuns += 1;
            ctx.json({ from: 'route-mw' });
          }
        : async (_ctx: Context, next) => {
            routeMwRuns += 1;
            await next();
          };
    router.get('/', routeMw, handler);
  }

  const app = createApp({ router, env: 'production' });
  for (let i = 0; i < userMw - 1; i++) {
    app.use(async (_ctx, next) => {
      await next();
    });
  }
  let second = 'not-run';
  app.use(async (ctx, next) => {
    await next();
    if (asyncUpstream) await Promise.resolve();
    try {
      await (style === 'ctx.next()' ? ctx.next() : next());
      second = 'resolved';
    } catch (err) {
      second = err instanceof Error ? err.message : String(err);
    }
  });
  await app.ready();
  const res = await appFetch(app, new Request('http://localhost/'));
  return { status: res.status, second, handlerRuns, routeMwRuns };
}

describe('upstream double next() after the router settles', () => {
  const modes: RouteMode[] = ['none', 'short-circuit', 'calls-next'];
  const styles: CallStyle[] = ['ctx.next()', 'next param'];

  for (const mode of modes) {
    for (const style of styles) {
      for (const asyncUpstream of [false, true]) {
        for (const userMw of [1, 6]) {
          const stackLen = userMw + 1;
          it(`rejects: route=${mode} style=${style} asyncUpstream=${String(asyncUpstream)} stackLen=${String(stackLen)}`, async () => {
            const out = await run(userMw, mode, style, asyncUpstream);
            expect(out.status).toBe(200);
            expect(out.second).toBe(MULTIPLE_NEXT);
            expect(out.handlerRuns).toBe(mode === 'short-circuit' ? 0 : 1);
            expect(out.routeMwRuns).toBe(mode === 'none' ? 0 : 1);
          });
        }
      }
    }
  }
});

describe('async short-circuit cannot be bypassed by an upstream double ctx.next()', () => {
  for (const extra of [0, 4]) {
    it(`protected handler never runs (extra middleware below auth: ${String(extra)})`, async () => {
      const router = createRouter();
      let protectedRuns = 0;
      router.get('/admin', (ctx: Context) => {
        protectedRuns += 1;
        ctx.json({ secret: true });
      });
      const app = createApp({ router, env: 'production' });
      let second = 'not-run';
      app.use(async (ctx, next) => {
        await next();
        try {
          await ctx.next();
          second = 'resolved';
        } catch (err) {
          second = err instanceof Error ? err.message : String(err);
        }
      });
      app.use(async (ctx) => {
        await Promise.resolve();
        ctx.status = 401;
        ctx.json({ error: 'unauthorized' });
      });
      for (let i = 0; i < extra; i++) {
        app.use(async (_ctx, next) => {
          await next();
        });
      }
      await app.ready();
      const res = await appFetch(app, new Request('http://localhost/admin'));
      expect(res.status).toBe(401);
      expect(second).toBe(MULTIPLE_NEXT);
      expect(protectedRuns).toBe(0);
    });
  }
});

describe('ctx.next() inside a route handler or route middleware stays a safe no-op', () => {
  for (const userMw of [1, 5]) {
    it(`handler-level ctx.next() resolves (stackLen=${String(userMw + 1)})`, async () => {
      const router = createRouter();
      let reached = false;
      router.get(
        '/',
        async (ctx: Context) => {
          await ctx.next();
        },
        async (ctx: Context) => {
          reached = true;
          await ctx.next();
          ctx.json({ ok: true });
        }
      );
      const app = createApp({ router, env: 'production' });
      for (let i = 0; i < userMw; i++) {
        app.use(async (_ctx, next) => {
          await next();
        });
      }
      await app.ready();
      const res = await appFetch(app, new Request('http://localhost/'));
      expect(res.status).toBe(200);
      expect(reached).toBe(true);
    });
  }
});

describe('upstream double next() after a route miss', () => {
  for (const style of ['ctx.next()', 'next param'] as const) {
    for (const userMw of [1, 6]) {
      it(`rejects: style=${style} stackLen=${String(userMw + 1)}`, async () => {
        const router = createRouter();
        router.get('/', (ctx: Context) => {
          ctx.json({ ok: true });
        });
        const app = createApp({ router, env: 'production' });
        for (let i = 0; i < userMw - 1; i++) {
          app.use(async (_ctx, next) => {
            await next();
          });
        }
        let second = 'not-run';
        app.use(async (ctx, next) => {
          await next();
          try {
            await (style === 'ctx.next()' ? ctx.next() : next());
            second = 'resolved';
          } catch (err) {
            second = err instanceof Error ? err.message : String(err);
          }
        });
        await app.ready();
        const res = await appFetch(app, new Request('http://localhost/missing'));
        expect(res.status).toBe(404);
        expect(second).toBe(MULTIPLE_NEXT);
      });
    }
  }
});

describe('handlers that throw hostile non-Error values still answer the client', () => {
  it('turns a null-prototype throw into a 500 instead of crashing dispatch', async () => {
    const router = createRouter();
    router.get('/', () => {
      throw Object.create(null);
    });
    const app = createApp({ router, env: 'production' });
    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/'));
    expect(res.status).toBe(500);
  });
});
