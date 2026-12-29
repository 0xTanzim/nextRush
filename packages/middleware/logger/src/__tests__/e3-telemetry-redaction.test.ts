import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createTelemetry } from '@nextrush/telemetry';
import { testRequest } from '@nextrush/testing';
import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { logger, type LogEntry, type LoggerMiddlewareOptions } from '../index';

const UNTRACEABLE = '00000000000000000000000000000000';
const W3C_TRACE = /^[0-9a-f]{32}$/;
const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');

function createMockContext(overrides: Partial<Context> = {}): Context {
  const headers: Record<string, string | string[] | undefined> = {};
  const responseHeaders: Record<string, string> = {};
  return {
    method: 'GET',
    url: '/users',
    path: '/users',
    query: {},
    params: {},
    headers,
    ip: '127.0.0.1',
    body: undefined,
    status: 200,
    state: {},
    raw: { req: {} as never, res: {} as never },
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    set: vi.fn((key: string, value: string) => {
      responseHeaders[key.toLowerCase()] = value;
    }),
    get: vi.fn((key: string) => headers[key.toLowerCase()]),
    next: vi.fn(),
    ...overrides,
  } as Context;
}

async function runWithCapturedLogs(
  options: LoggerMiddlewareOptions,
  fn: (mw: ReturnType<typeof logger>) => Promise<void>,
): Promise<LogEntry[]> {
  const entries: LogEntry[] = [];
  const mw = logger({
    ...options,
    transports: [
      (entry: LogEntry) => {
        entries.push(entry);
      },
    ],
  });
  await fn(mw);
  return entries;
}

describe('E3 @nextrush/logger telemetry, redaction, and error containment', () => {
  it('propagates trace_id, span_id, and trace_flags from telemetryContext into log entries', async () => {
    const ctx = createMockContext();
    (ctx as unknown as Record<symbol, unknown>)[Symbol.for('nr.telemetryCarrier')] = {
      token: {
        traceCtx: {
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '00f067aa0ba902b7',
          traceFlags: 1,
        },
      },
    };

    const entries = await runWithCapturedLogs({ logRequestStart: false }, async (mw) => {
      await mw(ctx, async () => {
        ctx.status = 200;
      });
    });

    expect(entries).toHaveLength(1);
    const completion = entries[entries.length - 1]!;
    expect(completion.data?.trace_id).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(completion.data?.span_id).toBe('00f067aa0ba902b7');
    expect(completion.data?.trace_flags).toBe('01');
  });

  it('reads observe handle logContext from options.app.capabilities and ignores globalThis', async () => {
    const g = globalThis as unknown as Record<symbol, unknown>;
    const prev = g[Symbol.for('nr.observeHandle')];
    g[Symbol.for('nr.observeHandle')] = {
      logContext: () => ({
        trace_id: 'cccccccccccccccccccccccccccccccc',
        span_id: 'dddddddddddddddd',
        trace_flags: '01',
      }),
    };

    const appA = createApp();
    appA.capabilities.set(Symbol.for('nr.observeHandle'), {
      logContext: () => ({
        trace_id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        span_id: 'bbbbbbbbbbbbbbbb',
        trace_flags: '01',
      }),
    });
    const appB = createApp();

    try {
      const ctxA = createMockContext();
      const entriesA = await runWithCapturedLogs({ logRequestStart: false, app: appA }, async (mw) => {
        await mw(ctxA, async () => {
          ctxA.status = 201;
        });
      });
      const completionA = entriesA[entriesA.length - 1]!;
      expect(completionA.data?.trace_id).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
      expect(completionA.data?.span_id).toBe('bbbbbbbbbbbbbbbb');
      expect(completionA.data?.trace_flags).toBe('01');

      const ctxB = createMockContext();
      const entriesB = await runWithCapturedLogs({ logRequestStart: false, app: appB }, async (mw) => {
        await mw(ctxB, async () => {
          ctxB.status = 201;
        });
      });
      expect(entriesB[entriesB.length - 1]!.data?.trace_id).toBeUndefined();
    } finally {
      if (prev === undefined) Reflect.deleteProperty(g, Symbol.for('nr.observeHandle'));
      else g[Symbol.for('nr.observeHandle')] = prev;
    }
  });

  it('redacts sensitive query parameters without mutating ctx.query', async () => {
    const originalQuery = {
      page: '2',
      token: 'secret-tok-123',
      api_key: 'my-key',
      password: 'hunter2password',
      bearer: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig',
    };
    const ctx = createMockContext({
      url: '/users?page=2&token=secret-tok-123',
      query: { ...originalQuery },
    });

    const entries = await runWithCapturedLogs({ logRequestStart: true, minLevel: 'debug' }, async (mw) => {
      await mw(ctx, async () => {
        ctx.status = 200;
      });
    });

    expect(ctx.query).toEqual(originalQuery);
    const completion = entries[entries.length - 1]!;
    const loggedQuery = completion.data?.query as Record<string, unknown>;
    expect(loggedQuery).toEqual({
      page: '2',
      token: '[REDACTED]',
      api_key: '[REDACTED]',
      password: '[REDACTED]',
      bearer: '[REDACTED]',
    });
  });

  it('captures accurate error status (err.status ?? 500) and survives unprintable thrown objects', async () => {
    const ctx = createMockContext({ status: 200 });
    const unprintable = Object.create(null) as Record<string, unknown>;
    unprintable.toString = () => {
      throw new Error('cannot stringify');
    };
    unprintable.status = 422;

    let caught: unknown;
    const entries = await runWithCapturedLogs({ logRequestStart: false }, async (mw) => {
      try {
        await mw(ctx, async () => {
          throw unprintable;
        });
      } catch (err) {
        caught = err;
      }
    });

    expect(caught).toBe(unprintable);
    const completion = entries[entries.length - 1]!;
    expect(completion.data?.status).toBe(422);
    expect(completion.error?.name).toBe('Error');
    expect(completion.error?.message).toBe('Non-Error value thrown (not convertible to string)');
  });

  it('forwards logs to optional TelemetryObserver emitLog hook without crashing on hook error', async () => {
    const emitLog = vi.fn(() => {
      throw new Error('sink failure');
    });
    const ctx = createMockContext();
    (ctx as unknown as Record<symbol, unknown>)[Symbol.for('nr.telemetryCarrier')] = {
      observer: { emitLog },
    };

    const mw = logger({ logRequestStart: false });
    await expect(
      mw(ctx, async () => {
        ctx.status = 200;
      }),
    ).resolves.toBeUndefined();

    expect(emitLog).toHaveBeenCalledTimes(1);
  });

  it('propagates live createTelemetry() W3C trace_id into log entries on sampled requests', async () => {
    const spans: { traceId: string }[] = [];
    const entries: LogEntry[] = [];
    const tel = createTelemetry({
      serviceName: 'logger-trace-correlation',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.use(
      logger({
        logRequestStart: false,
        transports: [(entry) => { entries.push(entry); }],
      }),
    );
    app.get('/ok', (ctx) => {
      ctx.status = 200;
      ctx.send('ok');
    });
    await app.ready();

    const res = await testRequest(app,new Request('http://localhost/ok'));
    expect(res.status).toBe(200);
    const completion = entries[entries.length - 1]!;
    expect(completion.data?.trace_id).toMatch(W3C_TRACE);
    expect(completion.data?.trace_id).not.toBe(UNTRACEABLE);
    expect(spans[0]?.traceId).toMatch(W3C_TRACE);
    expect(completion.data?.trace_id).toBe(spans[0]?.traceId);
    await app.close();
  });

  it('never emits the all-zero untraceable sentinel as logger trace_id on unsampled requests', async () => {
    const entries: LogEntry[] = [];
    const tel = createTelemetry({
      serviceName: 'logger-unsampled-trace',
      sampling: { ratio: 0 },
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.use(
      logger({
        logRequestStart: false,
        transports: [(entry) => { entries.push(entry); }],
      }),
    );
    app.get('/ok', (ctx) => {
      ctx.status = 200;
      ctx.send('ok');
    });
    await app.ready();

    const res = await testRequest(app,new Request('http://localhost/ok'));
    expect(res.status).toBe(200);
    const completion = entries[entries.length - 1]!;
    expect(completion.data?.trace_id).not.toBe(UNTRACEABLE);
    await app.close();
  });

  it('reads carrier.token.traceCtx for log correlation and skips the all-zero sentinel', async () => {
    const ctx = createMockContext();
    (ctx as unknown as Record<symbol, unknown>)[TELEMETRY_CARRIER_KEY] = {
      token: {
        traceCtx: {
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '00f067aa0ba902b7',
          traceFlags: 1,
        },
      },
    };

    const entries = await runWithCapturedLogs({ logRequestStart: false }, async (mw) => {
      await mw(ctx, async () => {
        ctx.status = 200;
      });
    });
    expect(entries[entries.length - 1]!.data?.trace_id).toBe('4bf92f3577b34da6a3ce929d0e0e4736');

    const sentinelCtx = createMockContext();
    (sentinelCtx as unknown as Record<symbol, unknown>)[TELEMETRY_CARRIER_KEY] = {
      token: {
        traceCtx: {
          traceId: UNTRACEABLE,
          spanId: '00f067aa0ba902b7',
          traceFlags: 0,
        },
      },
    };
    const sentinelEntries = await runWithCapturedLogs({ logRequestStart: false }, async (mw) => {
      await mw(sentinelCtx, async () => {
        sentinelCtx.status = 200;
      });
    });
    expect(sentinelEntries[sentinelEntries.length - 1]!.data?.trace_id).not.toBe(UNTRACEABLE);
  });
});
