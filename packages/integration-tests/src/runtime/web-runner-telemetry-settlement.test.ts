import { appFetch, fetchFor } from '../_test-fetch';
import { createApp } from '@nextrush/core';
import { registerCompiler } from '@nextrush/core/compiler';
import { createRouter } from '@nextrush/router';

registerCompiler();
import { INGRESS_TIME_KEY } from '@nextrush/stage-meta';
import { describe, expect, it } from 'vitest';

describe('web runner telemetry settlement', () => {
  it('finalizes exactly once with 504 when an armed deadline fires while ctx.status is still 200', async () => {
    const ends: number[] = [];
    const app = createApp({
      router: createRouter(),
    });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: (_token, status) => {
        ends.push(status);
      },
    });
    app.get('/hang', async (ctx) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 80));
      ctx.status = 200;
      ctx.body = 'late';
    });
    await app.ready();

    const res = await fetchFor(app, { timeout: 20 })(new Request('http://localhost/hang'));
    expect(res.status).toBe(504);
    expect(ends).toEqual([504]);
    await app.close();
  });

  it('passes a monotonic startNs into onRequestStart on app.fetch when telemetry is present', async () => {
    const starts: number[] = [];
    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver({
      onRequestStart(_ctx, startNs) {
        starts.push(startNs);
        return { traceCtx: { sampled: true } };
      },
      onRequestEnd() {
        return;
      },
    });
    app.get('/t', (ctx) => {
      ctx.status = 204;
    });
    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/t'));
    expect(res.status).toBe(204);
    expect(starts).toHaveLength(1);
    expect(starts[0]).toBeGreaterThan(0);
    await app.close();
  });

  it('passes options.fetch.onError status 418 into finalizeTelemetry exactly once', async () => {
    const ends: number[] = [];
    const app = createApp({
      router: createRouter(),
    });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: (_token, status) => {
        ends.push(status);
      },
    });
    app.get('/boom', () => {
      throw new Error('boom');
    });
    await app.ready();
    const res = await fetchFor(app, {
      onError: () => new Response('teapot', { status: 418 }),
    })(new Request('http://localhost/boom'));
    expect(res.status).toBe(418);
    expect(ends).toEqual([418]);
    await app.close();
  });

  it('stamps ingress time on a fresh web context before telemetry dispatch', async () => {
    let ingress: unknown;
    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: () => undefined,
    });
    app.get('/ingress', (ctx) => {
      ingress = (ctx as unknown as Record<symbol, unknown>)[INGRESS_TIME_KEY];
      ctx.status = 204;
    });
    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/ingress'));
    expect(res.status).toBe(204);
    expect(typeof ingress).toBe('number');
    await app.close();
  });

  it('still answers the deadline response when finalization throws', async () => {
    const app = createApp({
      router: createRouter(),
    });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: () => {
        throw new Error('observer failure');
      },
    });
    app.get('/hang', async (ctx) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 80));
      ctx.status = 200;
      ctx.body = 'late';
    });
    await app.ready();
    const raced = await Promise.race([
      fetchFor(app, { timeout: 20 })(new Request('http://localhost/hang')),
      new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 500)),
    ]);
    expect(raced).not.toBe('pending');
    expect((raced as Response).status).toBe(504);
    await app.close();
  });

  it('records 504 instead of 499 on timeout when onRequestStart reads ctx.signal', async () => {
    const ends: { status: number; aborted: boolean }[] = [];
    const app = createApp({
      router: createRouter(),
    });
    app.setTelemetryObserver({
      onRequestStart: (ctx) => {
        expect((ctx as { signal?: AbortSignal }).signal).toBeDefined();
        return { traceCtx: { sampled: true } };
      },
      onRequestEnd: (_tok, status, _reqBytes, _resBytes, aborted) => {
        ends.push({ status, aborted });
      },
    });
    app.get('/hang-signal', async (ctx) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 80));
      ctx.status = 200;
      ctx.body = 'late';
    });
    await app.ready();
    const res = await fetchFor(app, { timeout: 20 })(new Request('http://localhost/hang-signal'));
    expect(res.status).toBe(504);
    expect(ends).toEqual([{ status: 504, aborted: false }]);
    await app.close();
  });

  it('preserves ingress bounds and exact settlement across seeded signal, timeout, and observer-throw cases', async () => {
    let seed = 20261216;
    const nextBit = (): boolean => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed & 1) === 1;
    };
    for (let i = 0; i < 8; i++) {
      const readSignal = nextBit();
      const timedOut = nextBit();
      const throwOnEnd = nextBit();
      const ends: number[] = [];
      const startNsSeen: number[] = [];
      const app = createApp({
        router: createRouter(),
      });
      app.setTelemetryObserver({
        onRequestStart: (ctx, startNs) => {
          startNsSeen.push(startNs);
          if (readSignal) expect((ctx as { signal?: AbortSignal }).signal).toBeDefined();
          return { traceCtx: { sampled: true } };
        },
        onRequestEnd: (_tok, status) => {
          ends.push(status);
          if (throwOnEnd) throw new Error('observer-boom');
        },
      });
      app.get('/prop', async (ctx) => {
        if (timedOut) {
          await new Promise<void>((resolve) => setTimeout(resolve, 60));
        }
        ctx.status = 200;
        ctx.body = 'ok';
      });
      await app.ready();
      const res = await fetchFor(app, { timeout: 15 })(new Request('http://localhost/prop'));
      const expectedStatus = timedOut ? 504 : throwOnEnd ? 500 : 200;
      expect(res.status).toBe(expectedStatus);
      expect(ends).toEqual([200 === expectedStatus ? 200 : timedOut ? 504 : 200]);
      expect(startNsSeen[0]).toBeGreaterThan(0);
      await app.close();
    }
  });
});
