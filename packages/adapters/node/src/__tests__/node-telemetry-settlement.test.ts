import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

describe('Node adapter telemetry settlement', () => {
  let instance: ServerInstance | undefined;

  afterEach(async () => {
    if (instance !== undefined) {
      await instance.close();
      instance = undefined;
    }
  });

  it('emits exactly one onRequestEnd(504) for Node handler timeouts', async () => {
    const ends: number[] = [];
    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: (_token, status) => {
        ends.push(status);
      },
    });
    app.get('/slow', async (ctx) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 80));
      ctx.status = 200;
      ctx.body = 'late';
    });

    instance = await serve(app, { port: 0, timeout: 20 });
    const res = await fetch(`http://127.0.0.1:${String(instance.port)}/slow`);
    expect(res.status).toBe(504);
    expect(ends).toEqual([504]);
  });

  it('exposes finalizeTelemetry for exact-status settlement on the Node adapter path', async () => {
    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: () => undefined,
    });
    app.get('/ok', (ctx) => {
      ctx.status = 200;
      ctx.body = 'ok';
    });
    await app.ready();
    expect(typeof (app as { finalizeTelemetry?: unknown }).finalizeTelemetry).toBe('function');
    await app.close();
  });
});
