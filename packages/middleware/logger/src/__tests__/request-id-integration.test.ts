import { describe, expect, it } from 'vitest';
import { logger, attachLogger, type LogEntry, type LogTransport, type LoggerContext } from '../index.js';
import type { Context } from '@nextrush/types';

function createMemoryTransport() {
  const entries: LogEntry[] = [];
  const transport: LogTransport = (entry: LogEntry) => {
    entries.push(entry);
  };
  return { entries, transport };
}

function makeCtx(opts: { headers?: Record<string, string>; state?: Record<string, unknown> } = {}) {
  const reqHeaders = { ...(opts.headers ?? {}) };
  const resHeaders = new Map<string, string>();
  const ctx = {
    method: 'GET',
    path: '/items',
    url: '/items',
    status: 200,
    ip: '127.0.0.1',
    headers: reqHeaders,
    query: {},
    state: { ...(opts.state ?? {}) },
    get(name: string) {
      return reqHeaders[name.toLowerCase()];
    },
    set(name: string, value: string) {
      resHeaders.set(name.toLowerCase(), value);
    },
  } as unknown as Context;
  return { ctx, reqHeaders, resHeaders };
}

describe('@nextrush/logger requestId state continuity', () => {
  it('reuses ctx.state.requestId across ctx.log, emitted records, and response header without mutating ctx.headers', async () => {
    const { entries, transport } = createMemoryTransport();
    const mw = logger({ transports: [transport], logRequestStart: false });
    const { ctx, reqHeaders, resHeaders } = makeCtx({ state: { requestId: 'req-from-state-1' } });

    await mw(ctx, async () => {
      expect((ctx as LoggerContext).log.getCorrelationId()).toBe('req-from-state-1');
    });

    expect(resHeaders.get('x-request-id')).toBe('req-from-state-1');
    expect(reqHeaders['x-request-id']).toBeUndefined();
    expect(entries.length).toBeGreaterThanOrEqual(1);
    expect(entries[0]?.correlationId).toBe('req-from-state-1');
  });

  it('prefers trusted ctx.state.requestId over spoofed incoming x-request-id header', async () => {
    const { entries, transport } = createMemoryTransport();
    const mw = logger({ transports: [transport], logRequestStart: false });
    const { ctx, resHeaders } = makeCtx({
      headers: { 'x-request-id': 'attacker-spoofed-id' },
      state: { requestId: 'server-minted-id' },
    });

    await mw(ctx, async () => undefined);

    expect(resHeaders.get('x-request-id')).toBe('server-minted-id');
    expect(entries[0]?.correlationId).toBe('server-minted-id');
  });

  it('supports custom stateKey in both logger() and attachLogger()', async () => {
    const { entries, transport } = createMemoryTransport();
    const mw1 = logger({
      stateKey: 'correlationId',
      correlationIdHeader: 'x-correlation-id',
      transports: [transport],
      logRequestStart: false,
    });
    const r1 = makeCtx({ state: { correlationId: 'corr-1' } });
    await mw1(r1.ctx, async () => undefined);
    expect(r1.resHeaders.get('x-correlation-id')).toBe('corr-1');
    expect(entries[0]?.correlationId).toBe('corr-1');

    const mw2 = attachLogger({
      stateKey: 'correlationId',
      correlationIdHeader: 'x-correlation-id',
      transports: [transport],
    });
    const r2 = makeCtx({ state: { correlationId: 'corr-2' } });
    await mw2(r2.ctx, async () => {
      expect((r2.ctx as LoggerContext).log.getCorrelationId()).toBe('corr-2');
    });
    expect(r2.resHeaders.get('x-correlation-id')).toBe('corr-2');
  });

  it('rejects CRLF and oversized ctx.state.requestId values and generates a safe replacement', async () => {
    const { entries, transport } = createMemoryTransport();
    const mw = logger({ transports: [transport], logRequestStart: false });

    const r1 = makeCtx({ state: { requestId: 'bad\r\nid' } });
    await mw(r1.ctx, async () => undefined);
    const id1 = r1.resHeaders.get('x-request-id') ?? '';
    expect(id1).not.toContain('\r');
    expect(id1).not.toContain('\n');
    expect(id1).not.toBe('bad\r\nid');
    expect(id1.length).toBeGreaterThan(0);
    expect(entries[0]?.correlationId).toBe(id1);

    const r2 = makeCtx({ state: { requestId: 'a'.repeat(129) } });
    await mw(r2.ctx, async () => undefined);
    const id2 = r2.resHeaders.get('x-request-id') ?? '';
    expect(id2.length).toBeLessThanOrEqual(128);
    expect(id2).not.toBe('a'.repeat(129));
  });

  it.each(['__proto__', 'prototype', 'constructor'])('rejects unsafe stateKey %s at construction', (key) => {
    expect(() => logger({ stateKey: key })).toThrow(/Unsafe stateKey/);
    expect(() => attachLogger({ stateKey: key })).toThrow(/Unsafe stateKey/);
  });

  it('isolates correlation IDs across 20 concurrent async requests completing out of order', async () => {
    const { entries, transport } = createMemoryTransport();
    const mw = logger({ transports: [transport], logRequestStart: false });
    const tasks = Array.from({ length: 20 }, async (_, i) => {
      const id = `req-concurrent-${String(i)}`;
      const { ctx, resHeaders } = makeCtx({ state: { requestId: id } });
      await mw(ctx, async () => {
        await new Promise((resolve) => setTimeout(resolve, (20 - i) % 5));
        expect((ctx as LoggerContext).log.getCorrelationId()).toBe(id);
      });
      expect(resHeaders.get('x-request-id')).toBe(id);
    });

    await Promise.all(tasks);
    const loggedIds = new Set(entries.map((e) => e.correlationId));
    expect(loggedIds.size).toBe(20);
  });
});
