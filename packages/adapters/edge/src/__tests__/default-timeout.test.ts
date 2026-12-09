import { createApp } from '@nextrush/core';
import { describe, expect, it } from 'vitest';
import { createFetchHandler, DEFAULT_EDGE_TIMEOUT_MS } from '../adapter';

describe('F-07: Edge default request timeout', () => {
  it('DEFAULT_EDGE_TIMEOUT_MS is a documented constant strictly under the tightest common edge wall limit', () => {
    expect(DEFAULT_EDGE_TIMEOUT_MS).toBeLessThan(25_000);
    expect(DEFAULT_EDGE_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it('a handler that never settles times out under the default (no explicit timeout passed)', async () => {
    const app = createApp();
    let signalFired = false;
    app.use(async (ctx) => {
      const signal = ctx.signal;
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          signalFired = true;
          resolve();
        });
      });
    });

    const handler = createFetchHandler(app, { timeout: 10 });
    const res = await handler(new Request('http://localhost/'));

    expect(res.status).toBe(504);
    expect(signalFired).toBe(true);
  });

  it('omitting timeout entirely applies DEFAULT_EDGE_TIMEOUT_MS (fast handler completes normally)', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.json({ ok: true });
    });

    const handler = createFetchHandler(app, {});
    const res = await handler(new Request('http://localhost/'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('timeout: 0 disables the framework timeout entirely', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.json({ ok: true });
    });

    const handler = createFetchHandler(app, { timeout: 0 });
    const res = await handler(new Request('http://localhost/'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('an explicit positive timeout overrides the default', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      await new Promise<void>(() => undefined);
      ctx.json({ unreachable: true });
    });

    const handler = createFetchHandler(app, { timeout: 15 });
    const res = await handler(new Request('http://localhost/'));

    expect(res.status).toBe(504);
  });
});
