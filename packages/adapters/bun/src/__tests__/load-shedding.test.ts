import { createApp } from '@nextrush/core';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

let activeServer: ServerInstance | undefined;
const originalBun = (globalThis as Record<string, unknown>).Bun;

afterEach(async () => {
  if (activeServer) {
    await activeServer.close();
    activeServer = undefined;
  }
  (globalThis as Record<string, unknown>).Bun = originalBun;
});

describe('adapter-bun reusePort & CoDel load shedding', () => {
  it('forwards reusePort to Bun.serve and applies CoDel load shedding + bypass paths cleanly', async () => {
    let capturedInit: Record<string, unknown> | undefined;
    const stubServer = {
      port: 0,
      hostname: '127.0.0.1',
      requestIP: () => ({ address: '127.0.0.1' }),
      stop: async () => {},
      reload: () => {},
    };
    (globalThis as Record<string, unknown>).Bun = {
      serve(init: Record<string, unknown>) {
        capturedInit = init;
        return stubServer;
      },
    };

    const app = createApp();
    app.use((ctx) => {
      if (ctx.path === '/livez') ctx.json({ live: true });
      else if (ctx.path === '/readyz') ctx.json({ ready: true });
      else ctx.json({ ok: true });
    });

    // Warm global Request (Undici) before starting the load-shedder event-loop timer.
    const baselineReq = new Request('http://localhost/');

    activeServer = await serve(app, {
      port: 0,
      reusePort: true,
      loadShedding: { maxEventLoopDelayMs: 12 },
    });

    expect(capturedInit?.reusePort).toBe(true);
    const fetchFn = capturedInit?.fetch as (req: Request, srv: unknown) => Promise<Response> | Response;
    expect(typeof fetchFn).toBe('function');

    const ok = await fetchFn(baselineReq, stubServer);
    expect(ok.status).toBe(200);

    const start = performance.now();
    while (performance.now() - start < 35) {
    }

    const shed = await fetchFn(new Request('http://localhost/api'), stubServer);
    expect(shed.status).toBe(503);
    expect(shed.headers.get('retry-after')).toBe('1');

    const live = await fetchFn(new Request('http://localhost/livez?check=1'), stubServer);
    expect(live.status).toBe(200);
    const ready = await fetchFn(new Request('http://localhost/readyz'), stubServer);
    expect(ready.status).toBe(200);

    await new Promise((r) => setTimeout(r, 40));
    const recovered = await fetchFn(new Request('http://localhost/'), stubServer);
    expect(recovered.status).toBe(200);
  });

  it('sheds requests on maxRssRatio when configured', async () => {
    let capturedInit: Record<string, unknown> | undefined;
    const stubServer = {
      port: 0,
      hostname: '127.0.0.1',
      requestIP: () => ({ address: '127.0.0.1' }),
      stop: async () => {},
      reload: () => {},
    };
    (globalThis as Record<string, unknown>).Bun = {
      serve(init: Record<string, unknown>) {
        capturedInit = init;
        return stubServer;
      },
    };

    const app = createApp();
    app.use((ctx) => {
      ctx.json({ ok: true });
    });

    activeServer = await serve(app, {
      port: 0,
      loadShedding: { maxRssRatio: 1e-9, bypassPaths: ['/healthz'] },
    });

    const fetchFn = capturedInit?.fetch as (req: Request, srv: unknown) => Promise<Response> | Response;
    const shed = await fetchFn(new Request('http://localhost/'), stubServer);
    expect(shed.status).toBe(503);
    expect(shed.headers.get('retry-after')).toBe('1');

    const health = await fetchFn(new Request('http://localhost/healthz'), stubServer);
    expect(health.status).toBe(200);
  });
});
