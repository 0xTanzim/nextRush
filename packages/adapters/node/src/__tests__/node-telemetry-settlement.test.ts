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

  it('still answers the timeout response when telemetry finalization throws', async () => {
    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: () => {
        throw new Error('observer failure');
      },
    });
    app.get('/slow', async (ctx) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 80));
      ctx.status = 200;
      ctx.body = 'late';
    });
    instance = await serve(app, { port: 0, timeout: 20 });
    const raced = await Promise.race([
      fetch(`http://127.0.0.1:${String(instance.port)}/slow`),
      new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 1500)),
    ]);
    expect(raced).not.toBe('pending');
    expect((raced as Response).status).toBe(504);
  });

  it('settles telemetry with the timeout status after the client socket is destroyed', async () => {
    const ends: number[] = [];
    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: false } }),
      onRequestEnd: (_token, status) => {
        ends.push(status);
      },
    });
    app.get('/slow', async (ctx) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 120));
      ctx.status = 200;
      ctx.body = 'late';
    });
    instance = await serve(app, { port: 0, timeout: 40 });
    const controller = new AbortController();
    const pending = fetch(`http://127.0.0.1:${String(instance.port)}/slow`, {
      signal: controller.signal,
    }).catch(() => undefined);
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    controller.abort();
    await pending;
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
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
