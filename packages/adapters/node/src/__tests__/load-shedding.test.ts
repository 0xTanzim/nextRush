import { createApp } from '@nextrush/core';
import { registerCompiler } from '@nextrush/core/compiler';
import { createRouter } from '@nextrush/router';

registerCompiler();
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

let activeServer: ServerInstance | undefined;

afterEach(async () => {
  if (activeServer) {
    await activeServer.close();
    activeServer = undefined;
  }
});

describe('adapter-node CoDel load shedding', () => {
  it('sheds requests with 503 + Retry-After: 1 on event-loop delay and recovers cleanly while bypassing /livez & /readyz', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/', (ctx) => ctx.json({ ok: true }));
    app.get('/livez', (ctx) => ctx.json({ live: true }));
    app.get('/readyz', (ctx) => ctx.json({ ready: true }));

    activeServer = await serve(app, {
      port: 0,
      loadShedding: { maxEventLoopDelayMs: 60 },
    });
    const base = `http://127.0.0.1:${activeServer.port}`;

    const ok = await fetch(`${base}/`);
    expect(ok.status).toBe(200);

    const start = performance.now();
    while (performance.now() - start < 100) {
      void 0;
    }

    const shed = await fetch(`${base}/`);
    expect(shed.status).toBe(503);
    expect(shed.headers.get('retry-after')).toBe('1');

    const live = await fetch(`${base}/livez?probe=1`);
    expect(live.status).toBe(200);
    const ready = await fetch(`${base}/readyz`);
    expect(ready.status).toBe(200);

    await new Promise((r) => setTimeout(r, 80));
    const recovered = await fetch(`${base}/`);
    expect(recovered.status).toBe(200);
  });

  it('sheds requests when RSS exceeds configured maxRssRatio while preserving custom bypassPaths', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/api', (ctx) => ctx.json({ ok: true }));
    app.get('/health', (ctx) => ctx.json({ healthy: true }));

    activeServer = await serve(app, {
      port: 0,
      loadShedding: {
        maxRssRatio: 1e-9,
        bypassPaths: ['/health'],
      },
    });
    const base = `http://127.0.0.1:${activeServer.port}`;

    const shed = await fetch(`${base}/api`);
    expect(shed.status).toBe(503);
    expect(shed.headers.get('retry-after')).toBe('1');

    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
  });

  it('reports real request method and strips query string in shed telemetry', async () => {
    const recorded: { method: string; path: string; url: string }[] = [];
    const app = createApp({ router: createRouter() });
    app.post('/items', (ctx) => ctx.json({ ok: true }));
    app.setTelemetryObserver({
      onRequestStart(ctx) {
        recorded.push({ method: ctx.method, path: ctx.path, url: ctx.url });
        return null;
      },
      onRequestEnd() {},
    });

    activeServer = await serve(app, {
      port: 0,
      loadShedding: { maxRssRatio: 1e-9 },
    });
    const base = `http://127.0.0.1:${activeServer.port}`;

    const shed = await fetch(`${base}/items?token=super-secret`, { method: 'POST' });
    expect(shed.status).toBe(503);
    expect(recorded).toEqual([{ method: 'POST', path: '/items', url: '/items' }]);
  });

  it('rejects serve() and closes resources if onListen throws', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/', (ctx) => ctx.json({ ok: true }));

    await expect(
      serve(app, {
        port: 0,
        loadShedding: { maxRssRatio: 0.99 },
        onListen() {
          throw new Error('onListen boom');
        },
      })
    ).rejects.toThrow('onListen boom');
  });
});
