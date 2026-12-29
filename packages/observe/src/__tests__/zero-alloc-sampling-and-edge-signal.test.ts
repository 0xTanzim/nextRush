import { appFetch } from './_test-fetch';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { describe, expect, it, vi } from 'vitest';
import { createTelemetry, observe } from '../index';

describe('M1 Adversarial: Zero-Alloc sample:0 & Non-Node Signal Elision', () => {
  it('does not materialize ctx.state or AbortController on sample:0 direct route requests', async () => {
    const obs = observe({ service: 'm1-test', sample: 0, endpoints: false, wideEvents: false });
    const app = createApp({ router: createRouter(), telemetry: obs });

    let coldBeforeEnd: unknown[] | undefined;
    app.get('/hello', (ctx) => {
      coldBeforeEnd = (ctx as unknown as { _cold?: unknown[] })._cold;
      ctx.json({ ok: true });
    });
    await app.ready();

    const res = await appFetch(app, new Request('http://127.0.0.1/hello'));
    expect(res.status).toBe(200);
    expect(coldBeforeEnd?.[1]).toBeUndefined();
    expect(coldBeforeEnd?.[9]).toBeUndefined();

    await app.close();
  });

  it('does not invoke onStageStart or onStageEnd on global middleware when request is unsampled', async () => {
    const tel = createTelemetry({ serviceName: 'm1-stage-test', sampling: { ratio: 0 } });
    const onStageStart = vi.spyOn(tel.observer, 'onStageStart');
    const onStageEnd = vi.spyOn(tel.observer, 'onStageEnd');

    const app = createApp({ router: createRouter(), telemetry: tel });
    app.use(async (_ctx, next) => {
      await next();
    });
    app.use(async (_ctx, next) => {
      await next();
    });
    app.get('/mw', (ctx) => {
      ctx.json({ ok: true });
    });
    await app.ready();

    const res = await appFetch(app, new Request('http://127.0.0.1/mw'));
    expect(res.status).toBe(200);
    expect(onStageStart).not.toHaveBeenCalled();
    expect(onStageEnd).not.toHaveBeenCalled();

    await app.close();
    await tel.shutdown();
  });

  it('does not touch ctx.signal (combineAbortSignal) on unsampled async non-Node routes', async () => {
    const obs = observe({ service: 'm1-async-test', sample: 0, endpoints: false, wideEvents: false });
    const app = createApp({ router: createRouter(), telemetry: obs });

    let coldInAsyncHandler: unknown[] | undefined;
    app.get('/async', async (ctx) => {
      await Promise.resolve();
      coldInAsyncHandler = (ctx as unknown as { _cold?: unknown[] })._cold;
      ctx.json({ ok: true });
    });
    await app.ready();

    const req = new Request('http://127.0.0.1/async');
    const addListenerSpy = vi.spyOn(req.signal, 'addEventListener');
    const res = await appFetch(app, req);
    expect(res.status).toBe(200);
    expect(coldInAsyncHandler?.[9]).toBeUndefined();
    expect(addListenerSpy).not.toHaveBeenCalled();

    await app.close();
  });

  it('does not allocate extra own Symbol properties onto context when telemetry attaches carriers', async () => {
    const rawApp = createApp({ router: createRouter() });
    let baseOwnSyms = -1;
    rawApp.get('/hello', (ctx) => {
      baseOwnSyms = Object.getOwnPropertySymbols(ctx).length;
      ctx.json({ ok: true });
    });
    await rawApp.ready();
    await appFetch(rawApp, new Request('http://127.0.0.1/hello'));
    await rawApp.close();

    const obs = observe({ service: 'm1-shape', sample: 0, endpoints: false, wideEvents: false });
    const app = createApp({ router: createRouter(), telemetry: obs });
    let symCountInsideHandler = -1;
    app.get('/hello', (ctx) => {
      symCountInsideHandler = Object.getOwnPropertySymbols(ctx).length;
      ctx.json({ ok: true });
    });
    await app.ready();

    const res = await appFetch(app, new Request('http://127.0.0.1/hello'));
    expect(res.status).toBe(200);
    expect(symCountInsideHandler).toBe(baseOwnSyms);

    await app.close();
  });

  it('prevents double flush per Edge request when otel sink is attached', async () => {
    let flushCount = 0;
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      value: { userAgent: 'Cloudflare-Workers' },
      configurable: true,
    });
    const origWs = (globalThis as Record<string, unknown>).WebSocketPair;
    (globalThis as Record<string, unknown>).WebSocketPair = function MockWsPair() {};

    try {
      const obs = observe({
        service: 'm1-edge-flush',
        sample: 1.0,
        endpoints: false,
        wideEvents: false,
        sinks: [
          {
            id: 'mock-otel-like',
            onSpan() {},
            async flush() {
              flushCount++;
            },
          },
        ],
      });
      await obs.flush(200);
      expect(flushCount).toBe(1);
      await obs.shutdown();
    } finally {
      Object.defineProperty(globalThis, 'navigator', { value: origNav, configurable: true });
      if (origWs === undefined) delete (globalThis as Record<string, unknown>).WebSocketPair;
      else (globalThis as Record<string, unknown>).WebSocketPair = origWs;
    }
  });
});
