import { createApp, type Application } from '@nextrush/core';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

const SLOW_SHUTDOWN_TIMEOUT_MS = 5_000;
const FAST_DRAIN_BUDGET_MS = 300;

let server: ServerInstance | undefined;

afterEach(async () => {
  if (server) {
    await server.close().catch(() => undefined);
    server = undefined;
  }
});

describe('drainAndClose() — idle keep-alive release (F-05)', () => {
  it('calls server.closeIdleConnections() explicitly at drain start (6.1/6.2)', async () => {
    const app: Application = createApp();
    app.use(async (ctx) => {
      ctx.json({ ok: true });
    });

    server = await serve(app, {
      port: 0,
      host: '127.0.0.1',
      shutdownTimeout: SLOW_SHUTDOWN_TIMEOUT_MS,
    });
    const { port } = server;

    const response = await fetch(`http://127.0.0.1:${String(port)}/`, {
      headers: { Connection: 'keep-alive' },
    });
    expect(response.status).toBe(200);
    await response.text();

    const closeIdleConnectionsSpy = vi.spyOn(server.server as import('node:http').Server, 'closeIdleConnections');

    await server.close();

    expect(closeIdleConnectionsSpy).toHaveBeenCalled();
  });

  it('the drain does not depend on the force-close fallback timer (6.1/6.2)', async () => {
    const app: Application = createApp();
    app.use(async (ctx) => {
      ctx.json({ ok: true });
    });

    server = await serve(app, {
      port: 0,
      host: '127.0.0.1',
      shutdownTimeout: SLOW_SHUTDOWN_TIMEOUT_MS,
    });
    const { port } = server;

    const response = await fetch(`http://127.0.0.1:${String(port)}/`, {
      headers: { Connection: 'keep-alive' },
    });
    expect(response.status).toBe(200);
    await response.text();

    const closeAllConnectionsSpy = vi
      .spyOn(server.server as Server, 'closeAllConnections')
      .mockImplementation(() => undefined);

    const start = Date.now();
    await server.close();
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(FAST_DRAIN_BUDGET_MS);
    expect(closeAllConnectionsSpy).not.toHaveBeenCalled();
  });

  it('marks a response completed during drain with Connection: close (6.1/6.2)', async () => {
    const app: Application = createApp();
    let releaseHandler: (() => void) | undefined;
    const handlerStarted = new Promise<void>((resolveStarted) => {
      app.use(async (ctx) => {
        resolveStarted();
        await new Promise<void>((resolveHold) => {
          releaseHandler = resolveHold;
        });
        ctx.json({ ok: true });
      });
    });

    server = await serve(app, {
      port: 0,
      host: '127.0.0.1',
      shutdownTimeout: SLOW_SHUTDOWN_TIMEOUT_MS,
    });
    const { port } = server;

    const responsePromise = fetch(`http://127.0.0.1:${String(port)}/`);
    await handlerStarted;

    const closePromise = server.close();

    releaseHandler?.();

    const response = await responsePromise;
    expect(response.status).toBe(200);
    expect(response.headers.get('connection')).toBe('close');

    await closePromise;
  });

  it('does not mark a response Connection: close when no drain is in progress (6.1/6.2)', async () => {
    const app: Application = createApp();
    app.use(async (ctx) => {
      ctx.json({ ok: true });
    });

    server = await serve(app, { port: 0, host: '127.0.0.1' });
    const { port } = server;

    const response = await fetch(`http://127.0.0.1:${String(port)}/`, {
      headers: { Connection: 'keep-alive' },
    });
    expect(response.status).toBe(200);
    await response.text();

    expect(response.headers.get('connection')).not.toBe('close');
  });
});
