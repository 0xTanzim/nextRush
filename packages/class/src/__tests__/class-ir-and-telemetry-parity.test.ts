import { describe, expect, it } from 'vitest';
import { createRouter } from '@nextrush/router';
import { TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import type { Context, TelemetryObserver } from '@nextrush/types';

import { Controller, Get, UseGuard, UseInterceptor, UseMiddleware, registerControllers, type AppLike } from '../index.js';

function createDispatchApp(telemetryObserver?: TelemetryObserver): AppLike & {
  router: ReturnType<typeof createRouter>;
  dispatch(method: string, path: string): Promise<{ status: number; body: unknown }>;
} {
  const router = createRouter();
  return {
    router,
    ...(telemetryObserver !== undefined ? { telemetryObserver } : {}),
    get(path, ...handlers) {
      router.get(path, ...handlers);
      return this;
    },
    post(path, ...handlers) {
      router.post(path, ...handlers);
      return this;
    },
    put(path, ...handlers) {
      router.put(path, ...handlers);
      return this;
    },
    patch(path, ...handlers) {
      router.patch(path, ...handlers);
      return this;
    },
    delete(path, ...handlers) {
      router.delete(path, ...handlers);
      return this;
    },
    options(path, ...handlers) {
      router.options(path, ...handlers);
      return this;
    },
    head(path, ...handlers) {
      router.head(path, ...handlers);
      return this;
    },
    all(path, ...handlers) {
      router.all(path, ...handlers);
      return this;
    },
    async dispatch(method, path) {
      let body: unknown;
      const ctx = {
        method,
        path,
        status: 200,
        responded: false,
        params: {},
        query: {},
        headers: {},
        state: {},
        set() {},
        get() { return undefined; },
        json(payload: unknown, code?: number) {
          if (code !== undefined) ctx.status = code;
          (ctx as { responded: boolean }).responded = true;
          body = payload;
        },
        send(payload: unknown, code?: number) {
          if (code !== undefined) ctx.status = code;
          (ctx as { responded: boolean }).responded = true;
          body = payload;
        },
        ...(telemetryObserver !== undefined
          ? { [TELEMETRY_CARRIER_KEY]: { observer: telemetryObserver, token: { sampled: true } } }
          : {}),
      } as unknown as Context;
      await router.routes()(ctx, async () => undefined);
      return { status: ctx.status, body };
    },
  };
}

describe('@nextrush/class IR lowering and telemetry parity', () => {
  it('handles non-boolean falsy guard return values as 403 without throwing TypeError', async () => {
    @Controller('/guard-falsy')
    @UseGuard(() => null as unknown as boolean)
    class GuardFalsyController {
      @Get('/')
      index() {
        return { ok: true };
      }
    }

    const app = createDispatchApp();
    registerControllers(app, [GuardFalsyController]);

    const res = await app.dispatch('GET', '/guard-falsy');
    expect(res.status).toBe(403);
  });

  it('does not overwrite afterToken on double next() in sampled interceptor and settles route-middleware return values', async () => {
    const endedTokens: unknown[] = [];
    const startedTokens: unknown[] = [];
    let seq = 1;
    const observer = {
      onRequestStart: () => ({ sampled: true }),
      onRequestEnd: () => undefined,
      onStageStart: (_tok: unknown, name: string) => {
        const s = { id: seq++, name };
        startedTokens.push(s);
        return s;
      },
      onStageEnd: (_tok: unknown, stageTok: unknown) => {
        endedTokens.push(stageTok);
      },
    };

    @Controller('/ic-parity')
    @UseInterceptor(async (_ctx, next) => {
      await next();
      return next();
    })
    class DoubleNextController {
      @Get('/')
      index() {
        return { ok: true };
      }
    }

    @Controller('/mw-return')
    @UseMiddleware((_ctx, _next) => ({ shortCircuit: true }))
    class MwReturnController {
      @Get('/')
      index() {
        return { ok: false };
      }
    }

    const app = createDispatchApp(observer);
    registerControllers(app, [DoubleNextController, MwReturnController]);

    const res1 = await app.dispatch('GET', '/ic-parity');
    expect(res1.status).toBe(200);
    const afterStarted = startedTokens.filter((t) => (t as { name: string }).name === 'class.interceptor.after');
    for (const tok of afterStarted) {
      expect(endedTokens).toContain(tok);
    }

    const res2 = await app.dispatch('GET', '/mw-return');
    expect(res2.status).toBe(200);
    expect(res2.body).toEqual({ shortCircuit: true });
  });
});
