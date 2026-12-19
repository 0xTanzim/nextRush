import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { TIMED_OUT_KEY } from '@nextrush/types';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';
import { NodeContext } from '../context';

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

  it('records the committed 201 status on timeout when the handler already committed a response', async () => {
    const ends: number[] = [];
    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: false } }),
      onRequestEnd: (_tok, status) => {
        ends.push(status);
      },
    });
    app.get('/committed-hang', async (ctx) => {
      ctx.json({ ok: true }, 201);
      await new Promise<void>((resolve) => setTimeout(resolve, 120));
    });

    instance = await serve(app, { port: 0, timeout: 25 });
    const res = await fetch(`http://127.0.0.1:${String(instance.port)}/committed-hang`);
    expect(res.status).toBe(201);
    expect(ends).toEqual([201]);
  });

  it('records the committed 201 status when error formatting fails after response commit', async () => {
    const ends: number[] = [];
    const app = createApp({
      router: createRouter(),
      fetch: {
        onError: () => new Response('ignored', { status: 500 }),
      },
    });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: (_tok, status) => {
        ends.push(status);
      },
    });
    app.get('/committed-throw', async (ctx) => {
      ctx.json({ ok: true }, 201);
      throw new Error('post-commit boom');
    });

    instance = await serve(app, { port: 0 });
    const res = await fetch(`http://127.0.0.1:${String(instance.port)}/committed-throw`);
    expect(res.status).toBe(201);
    expect(ends).toEqual([201]);
  });

  it('settles Node responses and telemetry across seeded sampling, committed status, and observer throws', async () => {
    let seed = 20261216;
    const nextBit = (): boolean => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed & 1) === 1;
    };
    for (let i = 0; i < 6; i++) {
      const sampled = nextBit();
      const commitBeforeHang = nextBit();
      const throwOnEnd = nextBit();
      const ends: number[] = [];
      const app = createApp({ router: createRouter() });
      app.setTelemetryObserver({
        onRequestStart: () => ({ traceCtx: { sampled } }),
        onRequestEnd: (_tok, status) => {
          ends.push(status);
          if (throwOnEnd) throw new Error('end-boom');
        },
      });
      app.get('/prop', async (ctx) => {
        if (commitBeforeHang) ctx.json({ ok: true }, 201);
        await new Promise<void>((resolve) => setTimeout(resolve, 60));
      });

      const srv = await serve(app, { port: 0, timeout: 15 });
      try {
        const res = await fetch(`http://127.0.0.1:${String(srv.port)}/prop`);
        const expectedStatus = commitBeforeHang ? 201 : 504;
        expect(res.status).toBe(expectedStatus);
        expect(ends).toEqual([expectedStatus]);
      } finally {
        await srv.close();
      }
    }
  });

  it('marks TIMED_OUT_KEY on NodeContext when triggerTimeout runs', () => {
    const req = {
      method: 'GET',
      url: '/slow',
      headers: {},
      socket: {},
      on: () => req,
      once: () => req,
      off: () => req,
      removeListener: () => req,
    } as unknown as IncomingMessage;
    const res = {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      writeHead: () => res,
      setHeader: () => res,
      getHeader: () => undefined,
      removeHeader: () => res,
      end: () => res,
      on: () => res,
      once: () => res,
      off: () => res,
      removeListener: () => res,
    } as unknown as ServerResponse;

    const ctx = new NodeContext(req, res, '/slow');
    expect((ctx as unknown as Record<symbol, unknown>)[TIMED_OUT_KEY]).toBeUndefined();
    ctx.triggerTimeout();
    expect((ctx as unknown as Record<symbol, unknown>)[TIMED_OUT_KEY]).toBe(true);
  });
});
