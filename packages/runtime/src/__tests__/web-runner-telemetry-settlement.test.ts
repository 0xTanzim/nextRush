import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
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

  it('stamps INGRESS_TIME_KEY on app.fetch when telemetry is present', async () => {
    const ingress: number[] = [];
    const INGRESS_TIME_KEY = Symbol.for('nr.ingressMs');
    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver({
      onRequestStart(ctx) {
        const ms = (ctx as unknown as Record<symbol, unknown>)[INGRESS_TIME_KEY];
        if (typeof ms === 'number') ingress.push(ms);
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
    expect(ingress).toHaveLength(1);
    expect(ingress[0]).toBeGreaterThan(0);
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
});
