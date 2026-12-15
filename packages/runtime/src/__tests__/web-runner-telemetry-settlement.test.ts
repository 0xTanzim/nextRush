import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { INGRESS_TIME_KEY } from '@nextrush/types';
import { describe, expect, it } from 'vitest';

describe('web runner telemetry settlement', () => {
  it('finalizes exactly once with 504 when an armed deadline fires while ctx.status is still 200', async () => {
    const ends: number[] = [];
    const app = createApp({
      router: createRouter(),
      fetch: { timeout: 20 },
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

    const res = await app.fetch(new Request('http://localhost/hang'));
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
    const res = await app.fetch(new Request('http://localhost/t'));
    expect(res.status).toBe(204);
    expect(starts).toHaveLength(1);
    expect(starts[0]).toBeGreaterThan(0);
    await app.close();
  });

  it('passes options.fetch.onError status 418 into finalizeTelemetry exactly once', async () => {
    const ends: number[] = [];
    const app = createApp({
      router: createRouter(),
      fetch: {
        onError: () => new Response('teapot', { status: 418 }),
      },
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
    const res = await app.fetch(new Request('http://localhost/boom'));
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
    const res = await app.fetch(new Request('http://localhost/ingress'));
    expect(res.status).toBe(204);
    expect(typeof ingress).toBe('number');
    await app.close();
  });

  it('still answers the deadline response when finalization throws', async () => {
    const app = createApp({
      router: createRouter(),
      fetch: { timeout: 20 },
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
      app.fetch(new Request('http://localhost/hang')),
      new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 500)),
    ]);
    expect(raced).not.toBe('pending');
    expect((raced as Response).status).toBe(504);
    await app.close();
  });
});
