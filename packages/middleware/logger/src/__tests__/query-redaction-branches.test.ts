import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Context } from '@nextrush/types';
import { logger, type LogEntry } from '../index';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeCtx(init: {
  query?: Record<string, unknown>;
  omitQuery?: boolean;
  headers?: Record<string, string>;
  status?: number;
}): { ctx: Context; headers: Map<string, string> } {
  const headers = new Map<string, string>();
  for (const [k, v] of Object.entries(init.headers ?? {})) headers.set(k.toLowerCase(), v);
  const ctx = {
    method: 'GET',
    path: '/x',
    url: 'http://localhost/x',
    status: init.status ?? 200,
    ip: '127.0.0.1',
    query: init.query ?? {},
    params: {},
    state: {},
    headers: Object.fromEntries(headers),
    get: (name: string) => headers.get(name.toLowerCase()),
    set: (name: string, value: string) => headers.set(name.toLowerCase(), value),
  } as unknown as Context;
  if (init.omitQuery === true) {
    delete (ctx as unknown as { query?: unknown }).query;
  }
  return { ctx, headers };
}

function capturingLogger(): { entries: LogEntry[]; mw: ReturnType<typeof logger> } {
  const entries: LogEntry[] = [];
  const mw = logger({
    environment: 'test',
    minLevel: 'debug',
    transports: [
      (entry) => {
        entries.push(entry);
      },
    ],
  });
  return { entries, mw };
}

describe('query redaction matrix', () => {
  it('redacts sensitive keys and secret-shaped values including arrays', async () => {
    const { entries, mw } = capturingLogger();
    const { ctx } = makeCtx({
      query: {
        token: 'plain',
        count: 123,
        ids: ['plain', 'Bearer abcdefgh', 'AKIAABCDEFGHIJKLMNOP', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig'],
        flag: true,
      },
    });
    await mw(ctx, async () => undefined);

    const dump = JSON.stringify(entries);
    expect(dump).toContain('[REDACTED]');
    expect(dump).not.toContain('AKIAABCDEFGHIJKLMNOP');
    expect(dump).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(dump).not.toContain('Bearer abcdefgh');
  });

  it('omits query when the context exposes none', async () => {
    const { entries, mw } = capturingLogger();
    const { ctx } = makeCtx({ omitQuery: true });
    await mw(ctx, async () => undefined);
    expect(JSON.stringify(entries)).not.toContain('"query"');
  });
});

describe('correlation ids', () => {
  it('reuses an inbound correlation id header', async () => {
    const { mw } = capturingLogger();
    const { ctx, headers } = makeCtx({ headers: { 'x-request-id': 'inbound-id' } });
    await mw(ctx, async () => undefined);
    expect(headers.get('x-request-id')).toBe('inbound-id');
  });

  it('generates a correlation id when crypto.randomUUID is unavailable', async () => {
    vi.stubGlobal('crypto', {
      getRandomValues: (arr: Uint8Array): Uint8Array => {
        arr.fill(1);
        return arr;
      },
    });
    const { mw } = capturingLogger();
    const { ctx, headers } = makeCtx({});
    await mw(ctx, async () => undefined);
    expect(headers.get('x-request-id')).toBeTruthy();
  });
});

describe('completion paths', () => {
  it('propagates a throwing skip predicate', async () => {
    const mw = logger({
      environment: 'test',
      skip: () => {
        throw new Error('skip failed');
      },
    });
    const { ctx } = makeCtx({});
    await expect(mw(ctx, async () => undefined)).rejects.toThrow('skip failed');
  });

  it('logs an error completion and tolerates a throwing status getter', async () => {
    const { entries, mw } = capturingLogger();
    const { ctx } = makeCtx({});
    const err = new Error('boom');
    Object.defineProperty(err, 'status', {
      get(): number {
        throw new Error('status getter failed');
      },
    });
    await expect(
      mw(ctx, async () => {
        throw err;
      }),
    ).rejects.toBe(err);
    const dump = JSON.stringify(entries);
    expect(dump).toContain('"status":500');
    expect(dump).toContain('boom');
  });

  it('emits trace-level completions when configured', async () => {
    const { entries, mw } = capturingLogger();
    const traceMw = logger({
      environment: 'test',
      minLevel: 'trace',
      successLevel: 'trace',
      transports: [
        (entry) => {
          entries.push(entry);
        },
      ],
    });
    const { ctx } = makeCtx({});
    await traceMw(ctx, async () => undefined);
    expect(entries.some((e) => JSON.stringify(e).includes('trace') || JSON.stringify(e).includes('GET /x'))).toBe(
      true,
    );
    await mw(ctx, async () => undefined);
  });
});
