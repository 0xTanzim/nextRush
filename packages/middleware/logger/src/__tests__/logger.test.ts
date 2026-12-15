import { createApp } from '@nextrush/core';
import {
  DISPATCH_SETTLED_SYNC,
  MIDDLEWARE_META,
  RESOLVED_PROMISE,
  type Context,
  type Middleware,
} from '@nextrush/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as loggerApi from '../index';
import {
  attachLogger,
  createBatchTransport,
  createLogger,
  getLogger,
  hasLogger,
  logger,
  log,
  type ILogger,
  type LogEntry,
  type LogLevel,
  type LoggerContext,
  type LoggerMiddlewareOptions,
} from '../index';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOG_METHODS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;

function captureLogs(): { entries: LogEntry[]; transports: [(entry: LogEntry) => void] } {
  const entries: LogEntry[] = [];
  return {
    entries,
    transports: [
      (entry: LogEntry) => {
        entries.push(entry);
      },
    ],
  };
}

function expectOne(
  entries: LogEntry[],
  ctx: Context,
  exp: {
    level: LogEntry['level'];
    message: string;
    context?: string;
    method?: string;
    path?: string;
    status: number;
    query?: Record<string, unknown>;
    correlationId?: string;
    header?: string;
  }
): string {
  expect(entries).toHaveLength(1);
  const entry = entries[0]!;
  const correlationId = (ctx as LoggerContext).log.getCorrelationId();
  expect([entry.level, entry.message, entry.context]).toEqual([
    exp.level,
    exp.message,
    exp.context ?? 'nextrush',
  ]);
  expect(entry.correlationId).toBe(correlationId);
  if (exp.correlationId !== undefined) expect(correlationId).toBe(exp.correlationId);
  else expect(correlationId).toMatch(UUID_RE);
  expect(entry.error).toBeUndefined();
  const data: Record<string, unknown> = {
    method: exp.method ?? 'GET',
    path: exp.path ?? '/test',
    status: exp.status,
    duration: expect.any(Number),
  };
  if (exp.query !== undefined) data['query'] = exp.query;
  expect(entry.data).toEqual(data);
  expect(ctx.set).toHaveBeenCalledTimes(1);
  expect(ctx.set).toHaveBeenCalledWith(exp.header ?? 'x-request-id', correlationId);
  expect(hasLogger(ctx)).toBe(true);
  return correlationId!;
}

function createMockContext(overrides: Partial<Context> = {}): Context {
  const headers = (overrides.headers ?? {}) as Record<string, string | string[] | undefined>;
  return {
    method: 'GET',
    url: '/test',
    path: '/test',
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
    set: vi.fn(),
    get: vi.fn((key: string) => {
      const match = Object.keys(headers).find((k) => k.toLowerCase() === key.toLowerCase());
      return match === undefined ? undefined : headers[match];
    }),
    next: vi.fn(),
    ...overrides,
  } as Context;
}

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('public surface', () => {
  it('exports exactly 15 runtime symbols with exact types and meta', () => {
    expect(Object.keys(loggerApi).sort()).toEqual([
      'addGlobalTransport',
      'attachLogger',
      'configure',
      'createBatchTransport',
      'createContextMiddleware',
      'createFilteredTransport',
      'createLogger',
      'createRateLimitedTransport',
      'disableLogging',
      'getAsyncContext',
      'getLogger',
      'hasLogger',
      'log',
      'logger',
      'runWithContext',
    ]);
    const fns = [
      loggerApi.createLogger,
      loggerApi.configure,
      loggerApi.addGlobalTransport,
      loggerApi.disableLogging,
      loggerApi.createBatchTransport,
      loggerApi.createFilteredTransport,
      loggerApi.createRateLimitedTransport,
      loggerApi.runWithContext,
      loggerApi.getAsyncContext,
      loggerApi.createContextMiddleware,
      loggerApi.logger,
      loggerApi.attachLogger,
      loggerApi.hasLogger,
      loggerApi.getLogger,
    ];
    expect(fns.map((f) => typeof f)).toEqual(Array(14).fill('function'));
    expect(typeof log).toBe('object');
    expect([log.getContext(), log.getCorrelationId()]).toEqual(['app', undefined]);
    expect(LOG_METHODS.map((l) => typeof log[l])).toEqual(Array(6).fill('function'));
    const meta = (m: unknown) => (m as Record<symbol, unknown>)[MIDDLEWARE_META];
    expect([typeof logger(), meta(logger()), meta(attachLogger())]).toEqual([
      'function',
      { name: 'requestLogger', category: 'observability' },
      { name: 'attachLogger', category: 'observability' },
    ]);
  });

  it('derived loggers carry exact context/correlation into entries', () => {
    const rows: Array<{
      make: (l: ILogger) => ILogger;
      context: string;
      corr: string | undefined;
    }> = [
      { make: (l) => l, context: 'parent', corr: undefined },
      { make: (l) => l.child('child'), context: 'parent:child', corr: undefined },
      { make: (l) => l.withCorrelationId('test-123'), context: 'parent', corr: 'test-123' },
    ];
    for (const row of rows) {
      const { entries, transports } = captureLogs();
      const base = createLogger('parent', { silent: true, transports });
      const derived = row.make(base);
      expect([derived.getContext(), derived.getCorrelationId()]).toEqual([row.context, row.corr]);
      derived.info('derived entry');
      expect(entries).toHaveLength(1);
      expect([
        entries[0]!.level,
        entries[0]!.message,
        entries[0]!.context,
        entries[0]!.correlationId,
      ]).toEqual(['info', 'derived entry', row.context, row.corr]);
      expect([entries[0]!.data, entries[0]!.error]).toEqual([undefined, undefined]);
    }
    const fresh = createLogger('test', { silent: true });
    expect(LOG_METHODS.map((l) => fresh.isLevelEnabled(l))).toEqual(Array(6).fill(true));
  });
});

describe('logger() basics table', () => {
  const rows: Array<{
    name: string;
    over?: Partial<Context>;
    mutate?: (ctx: Context) => void;
    options?: LoggerMiddlewareOptions;
    level: LogEntry['level'];
    message: string;
    method?: string;
    path?: string;
    status: number;
    context?: string;
    query?: Record<string, unknown>;
  }> = [
    { name: 'default 200 info', level: 'info', message: 'GET /test', status: 200 },
    {
      name: '404 default warn',
      mutate: (c) => (c.status = 404),
      level: 'warn',
      message: 'GET /test',
      status: 404,
    },
    {
      name: '500 default error',
      mutate: (c) => (c.status = 500),
      level: 'error',
      message: 'GET /test',
      status: 500,
    },
    {
      name: 'POST query preserved',
      over: { method: 'POST', path: '/users', query: { page: '1', limit: '10' } },
      level: 'info',
      message: 'POST /users',
      method: 'POST',
      path: '/users',
      status: 200,
      query: { page: '1', limit: '10' },
    },
    {
      name: 'custom context',
      options: { context: 'my-api' },
      level: 'info',
      message: 'GET /test',
      status: 200,
      context: 'my-api',
    },
    {
      name: 'undefined status defaults 200',
      mutate: (c) => delete (c as unknown as Record<string, unknown>)['status'],
      level: 'info',
      message: 'GET /test',
      status: 200,
    },
    {
      name: 'empty path',
      over: { path: '' },
      level: 'info',
      message: 'GET ',
      path: '',
      status: 200,
    },
    {
      name: 'special chars path',
      over: { path: '/api/users/123?foo=bar&baz=qux' },
      level: 'info',
      message: 'GET /api/users/123?foo=bar&baz=qux',
      path: '/api/users/123?foo=bar&baz=qux',
      status: 200,
    },
    {
      name: 'unicode path',
      over: { path: '/café/☕' },
      level: 'info',
      message: 'GET /café/☕',
      path: '/café/☕',
      status: 200,
    },
  ];
  for (const row of rows) {
    it(row.name, async () => {
      const { entries, transports } = captureLogs();
      const ctx = createMockContext(row.over);
      row.mutate?.(ctx);
      const mw = logger({ silent: true, transports, logRequestStart: false, ...row.options });
      const next = vi.fn().mockResolvedValue(undefined);
      await mw(ctx, next);
      expect(next).toHaveBeenCalledTimes(1);
      expectOne(entries, ctx, row);
      if (row.query !== undefined) expect(ctx.query).toEqual(row.query);
    });
  }

  it('long path is preserved with exact lengths', async () => {
    const { entries, transports } = captureLogs();
    const path = '/api/' + 'a'.repeat(1000);
    const ctx = createMockContext({ path });
    await logger({ silent: true, transports, logRequestStart: false })(ctx, async () => {});
    expectOne(entries, ctx, { level: 'info', message: `GET ${path}`, path, status: 200 });
    expect([entries[0]!.data!['path'], entries[0]!.message].map((v) => String(v).length)).toEqual([
      1005, 1009,
    ]);
  });

  it('generateCorrelationId:false emits no header, entry corr undefined', async () => {
    const { entries, transports } = captureLogs();
    const ctx = createMockContext();
    await logger({
      silent: true,
      transports,
      logRequestStart: false,
      generateCorrelationId: false,
    })(ctx, async () => {});
    expect(ctx.set).not.toHaveBeenCalled();
    expect((ctx as LoggerContext).log.getCorrelationId()).toBeUndefined();
    expect(entries).toHaveLength(1);
    expect(entries[0]!.correlationId).toBeUndefined();
    expect(entries[0]!.data).toEqual({
      method: 'GET',
      path: '/test',
      status: 200,
      duration: expect.any(Number),
    });
  });
});

describe('correlation-id table', () => {
  const headersOf = (v: unknown) => ({ 'x-request-id': v }) as Record<string, unknown>;
  const rows: Array<{
    name: string;
    headers?: Record<string, unknown>;
    mutate?: (ctx: Context) => void;
    options?: LoggerMiddlewareOptions;
    expected: string;
    header?: string;
    forgedEcho?: boolean;
  }> = [
    { name: 'existing exact', headers: headersOf('existing-id-123'), expected: 'existing-id-123' },
    { name: 'array first wins', headers: headersOf(['id-1', 'id-2']), expected: 'id-1' },
    { name: 'uppercase key', headers: headersOf('uppercase-id'), expected: 'uppercase-id' },
    { name: 'empty string generates', headers: headersOf(''), expected: '' },
    { name: 'empty array generates', headers: headersOf([]), expected: '' },
    { name: 'null value generates', headers: headersOf(null), expected: '' },
    {
      name: 'non-string array head generates',
      headers: headersOf([123, 'string-id']),
      expected: '',
    },
    {
      name: 'CRLF id rejected not echoed',
      headers: headersOf('bad\r\nFAKE-LOG-LINE'),
      expected: '',
      forgedEcho: true,
    },
    { name: '129-char id rejected', headers: headersOf('x'.repeat(129)), expected: '' },
    { name: 'DEL id rejected', headers: headersOf('bad\x7f-id'), expected: '' },
    { name: 'control id rejected', headers: headersOf('bad\x01-id'), expected: '' },
    {
      name: 'undefined headers object generates',
      mutate: (c) => ((c as unknown as Record<string, unknown>)['headers'] = undefined),
      expected: '',
    },
    {
      name: 'null headers object generates',
      mutate: (c) => ((c as unknown as Record<string, unknown>)['headers'] = null),
      expected: '',
    },
    {
      name: 'string headers generates',
      mutate: (c) => ((c as unknown as Record<string, unknown>)['headers'] = 'not-an-object'),
      expected: '',
    },
    {
      name: 'custom header name',
      headers: { 'x-trace-id': 'trace-456' },
      options: { correlationIdHeader: 'x-trace-id' },
      expected: 'trace-456',
      header: 'x-trace-id',
    },
  ];
  for (const row of rows) {
    it(row.name, async () => {
      const { entries, transports } = captureLogs();
      const ctx = createMockContext(row.headers ? { headers: row.headers as never } : {});
      row.mutate?.(ctx);
      await logger({ silent: true, transports, logRequestStart: false, ...row.options })(
        ctx,
        async () => {}
      );
      const corr = expectOne(entries, ctx, {
        level: 'info',
        message: 'GET /test',
        status: 200,
        correlationId: row.expected === '' ? undefined : row.expected,
        header: row.header,
      });
      if (row.expected === '') expect(corr).toMatch(UUID_RE);
      if (row.forgedEcho) {
        expect(JSON.stringify(entries)).not.toContain('FAKE-LOG-LINE');
        expect(corr).not.toContain('\r');
      }
    });
  }

  it('generates 100 unique UUID correlation ids', async () => {
    const ids = new Set<string>();
    const mw = logger({ silent: true });
    for (let i = 0; i < 100; i++) {
      const ctx = createMockContext();
      await mw(ctx, async () => {});
      ids.add((ctx as LoggerContext).log.getCorrelationId()!);
    }
    expect(ids.size).toBe(100);
    expect([...ids].every((id) => UUID_RE.test(id))).toBe(true);
  });
});

describe('seeded property: status x levels x minLevel (300 combos)', () => {
  it('completion and handler emission match the independent level oracle', async () => {
    const rng = mulberry32(42);
    const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!;
    const idx = (l: LogLevel) => LOG_METHODS.indexOf(l);
    for (let n = 0; n < 300; n++) {
      const status = 100 + Math.floor(rng() * 500);
      const successLevel = pick(LOG_METHODS);
      const clientErrorLevel = pick(LOG_METHODS);
      const serverErrorLevel = pick(LOG_METHODS);
      const handlerLevel = pick(LOG_METHODS);
      const minLevel = rng() < 0.5 ? undefined : pick(LOG_METHODS);
      const mapped =
        status >= 500 ? serverErrorLevel : status >= 400 ? clientErrorLevel : successLevel;
      const enabled = (l: LogLevel) => minLevel === undefined || idx(l) >= idx(minLevel);
      const { entries, transports } = captureLogs();
      const ctx = createMockContext();
      const mw = logger({
        silent: true,
        transports,
        logRequestStart: false,
        successLevel,
        clientErrorLevel,
        serverErrorLevel,
        ...(minLevel === undefined ? {} : { minLevel }),
      });
      await mw(ctx, async () => {
        ctx.status = status;
        (ctx as LoggerContext).log[handlerLevel]('inside');
      });
      const expected: Array<[string, string]> = [];
      if (enabled(handlerLevel)) expected.push([handlerLevel, 'inside']);
      if (enabled(mapped)) expected.push([mapped, 'GET /test']);
      expect(entries.map((e) => [e.level, e.message])).toEqual(expected);
      const corr = (ctx as LoggerContext).log.getCorrelationId();
      expect(corr).toMatch(UUID_RE);
      expect(ctx.set).toHaveBeenCalledTimes(1);
      expect(ctx.set).toHaveBeenCalledWith('x-request-id', corr);
      const completion = entries.find((e) => e.message === 'GET /test');
      if (completion !== undefined) {
        expect(completion.data).toEqual({
          method: 'GET',
          path: '/test',
          status,
          duration: expect.any(Number),
        });
      }
    }
  });
});

describe('skip and error propagation', () => {
  it('skip true attaches nothing, skip false logs; skip throw rejects identity', async () => {
    for (const skipResult of [true, false]) {
      const { entries, transports } = captureLogs();
      const ctx = createMockContext({ path: '/health' });
      const skip = vi.fn(() => skipResult);
      const next = vi.fn().mockResolvedValue(undefined);
      await logger({ silent: true, transports, skip })(ctx, next);
      expect(skip).toHaveBeenCalledTimes(1);
      expect(skip).toHaveBeenCalledWith(ctx);
      expect(next).toHaveBeenCalledTimes(1);
      if (skipResult) {
        expect((ctx as LoggerContext).log).toBeUndefined();
        expect(hasLogger(ctx)).toBe(false);
        expect(ctx.set).not.toHaveBeenCalled();
        expect(entries).toHaveLength(0);
      } else {
        expect(hasLogger(ctx)).toBe(true);
      }
    }
    const ctx = createMockContext();
    const skipError = new Error('Skip error');
    await expect(
      logger({
        silent: true,
        skip: () => {
          throw skipError;
        },
      })(ctx, async () => {})
    ).rejects.toBe(skipError);
  });

  it('thrown values propagate identity with exact serialized completion entries', async () => {
    const errStatus = new Error('Invalid email format');
    const rows: Array<{
      thrown: unknown;
      ctxOver?: Partial<Context>;
      statusInCtx?: number;
      serMessage: string;
      status: number;
    }> = [
      { thrown: new Error('Test error'), serMessage: 'Test error', status: 500 },
      { thrown: 'string error', serMessage: 'string error', status: 500 },
      {
        thrown: errStatus,
        ctxOver: { method: 'POST', path: '/api/users' },
        statusInCtx: 400,
        serMessage: 'Invalid email format',
        status: 400,
      },
    ];
    for (const row of rows) {
      const { entries, transports } = captureLogs();
      const ctx = createMockContext(row.ctxOver);
      const mw = logger({ silent: true, transports, logRequestStart: false });
      await expect(
        mw(ctx, async () => {
          if (row.statusInCtx !== undefined) ctx.status = row.statusInCtx;
          throw row.thrown;
        })
      ).rejects.toBe(row.thrown);
      expect(entries).toHaveLength(1);
      const path = row.ctxOver?.path ?? '/test';
      const method = row.ctxOver?.method ?? 'GET';
      expect([entries[0]!.level, entries[0]!.message]).toEqual(['error', `${method} ${path}`]);
      expect(entries[0]!.data).toEqual({
        method,
        path,
        status: row.status,
        duration: expect.any(Number),
      });
      expect(entries[0]!.error).toMatchObject({ name: 'Error', message: row.serMessage });
      expect(entries[0]!.error!.stack!.split('\n')[0]).toBe(`Error: ${row.serMessage}`);
    }
  });
});

describe('ctx.log handler entries', () => {
  it('all six levels emit in order ahead of completion, same correlation', async () => {
    const { entries, transports } = captureLogs();
    const ctx = createMockContext();
    await logger({ silent: true, transports, logRequestStart: false })(ctx, async () => {
      const log = (ctx as LoggerContext).log;
      for (const level of LOG_METHODS) log[level](`${level} message`);
    });
    expect(entries.map((e) => [e.level, e.message])).toEqual([
      ...LOG_METHODS.map((l) => [l, `${l} message`] as [string, string]),
      ['info', 'GET /test'],
    ]);
    const corr = entries[0]!.correlationId;
    expect(corr).toMatch(UUID_RE);
    expect(entries.every((e) => e.correlationId === corr)).toBe(true);
  });

  it('handler data/error payloads serialize exactly (table)', async () => {
    const rows: Array<{
      level: LogLevel;
      run: (log: ILogger) => void;
      data: unknown;
      errorMessage?: string;
    }> = [
      { level: 'info', run: (l) => l.info('plain'), data: undefined },
      {
        level: 'info',
        run: (l) => l.info('with data', { userId: '123' }),
        data: { userId: '123' },
      },
      {
        level: 'info',
        run: (l) =>
          l.info('complex', {
            user: { id: 123, name: 'John' },
            items: [1, 2, 3],
            nested: { deep: { value: true } },
          }),
        data: {
          user: { id: 123, name: 'John' },
          items: [1, 2, 3],
          nested: { deep: { value: true } },
        },
      },
      {
        level: 'error',
        run: (l) => l.error('Failed', new Error('Something went wrong')),
        data: undefined,
        errorMessage: 'Something went wrong',
      },
      {
        level: 'warn',
        run: (l) =>
          l.warn('Validation failed', new Error('Invalid email format'), { field: 'email' }),
        data: { field: 'email' },
        errorMessage: 'Invalid email format',
      },
    ];
    for (const row of rows) {
      const { entries, transports } = captureLogs();
      const ctx = createMockContext();
      await logger({ silent: true, transports, logRequestStart: false })(ctx, async () => {
        row.run((ctx as LoggerContext).log);
      });
      expect(entries).toHaveLength(2);
      expect(entries[0]!.level).toBe(row.level);
      expect(entries[0]!.data).toEqual(row.data);
      if (row.errorMessage === undefined) expect(entries[0]!.error).toBeUndefined();
      else {
        expect(entries[0]!.error).toMatchObject({ name: 'Error', message: row.errorMessage });
        expect(entries[0]!.error!.stack!.split('\n')[0]).toBe(`Error: ${row.errorMessage}`);
      }
      expect(entries[1]).toMatchObject({ level: 'info', message: 'GET /test' });
    }
  });

  it('child, metadata and timer derivations emit exact entries', async () => {
    const { entries, transports } = captureLogs();
    const ctx = createMockContext({ headers: { 'x-request-id': 'derived-1' } });
    await logger({ silent: true, transports, logRequestStart: false })(ctx, async () => {
      const log = (ctx as LoggerContext).log;
      const child = log.child('database');
      expect([child.getContext(), child.getCorrelationId()]).toEqual([
        'nextrush:database',
        'derived-1',
      ]);
      child.info('Query executed');
      const enriched = log.withMetadata({ service: 'api' });
      expect([enriched.getContext(), enriched.getCorrelationId()]).toEqual([
        'nextrush',
        'derived-1',
      ]);
      enriched.info('With metadata', { extra: 1 });
      const timer = log.time('operation');
      expect(Object.keys(timer).sort()).toEqual(['elapsed', 'end']);
      await new Promise((r) => setTimeout(r, 10));
      const elapsed = timer.elapsed();
      expect(typeof elapsed).toBe('number');
      expect(elapsed).toBeGreaterThanOrEqual(8);
      const duration = timer.end('Operation completed');
      expect(duration).toBeGreaterThanOrEqual(elapsed);
      const timerEntry = entries[entries.length - 1]!;
      expect([timerEntry.level, timerEntry.message, timerEntry.performance?.duration]).toEqual([
        'debug',
        'Operation completed',
        duration,
      ]);
    });
    expect(entries.map((e) => [e.level, e.message, e.context])).toEqual([
      ['info', 'Query executed', 'nextrush:database'],
      ['info', 'With metadata', 'nextrush'],
      ['debug', 'Operation completed', 'nextrush'],
      ['info', 'GET /test', 'nextrush'],
    ]);
    expect(entries[1]!.data).toEqual({ service: 'api', extra: 1 });
    expect(entries.every((e) => e.correlationId === 'derived-1')).toBe(true);
  });

  it('logger identity persists through async work and multiple handlers', async () => {
    const { entries, transports } = captureLogs();
    const ctx = createMockContext();
    await logger({ silent: true, transports, logRequestStart: false })(ctx, async () => {
      const before = (ctx as LoggerContext).log;
      before.info('Before async');
      await new Promise((r) => setTimeout(r, 10));
      expect((ctx as LoggerContext).log).toBe(before);
      (ctx as LoggerContext).log.info('After async');
      (ctx as LoggerContext).log.info('Handler 2');
    });
    expect(entries.map((e) => e.message)).toEqual([
      'Before async',
      'After async',
      'Handler 2',
      'GET /test',
    ]);
  });
});

describe('attachLogger / hasLogger / getLogger', () => {
  it('attachLogger emits nothing itself; handler entry carries correlation', async () => {
    const { entries, transports } = captureLogs();
    const ctx = createMockContext({ headers: { 'x-request-id': 'attach-1' } });
    const mw = attachLogger({ silent: true, transports });
    await mw(ctx, async () => {
      expect(entries).toHaveLength(0);
      (ctx as LoggerContext).log.info('inside attach');
    });
    expect(entries).toHaveLength(1);
    expect([entries[0]!.level, entries[0]!.message, entries[0]!.correlationId]).toEqual([
      'info',
      'inside attach',
      'attach-1',
    ]);
    expect(ctx.set).toHaveBeenCalledTimes(1);
    expect(ctx.set).toHaveBeenCalledWith('x-request-id', 'attach-1');
    const bare = createMockContext();
    await attachLogger({ silent: true })(bare, async () => {});
    expect((bare as LoggerContext).log.getCorrelationId()).toMatch(UUID_RE);
  });

  it('hasLogger exact truth table; getLogger identity and fallbacks exact', async () => {
    const invalid: unknown[] = ['not a logger', 42, null, undefined, {}, { info: 'x' }, []];
    expect(
      invalid.map((v) => {
        const ctx = createMockContext();
        (ctx as { log?: unknown }).log = v;
        return hasLogger(ctx);
      })
    ).toEqual(Array(7).fill(false));
    const withInfo = createMockContext();
    (withInfo as { log?: unknown }).log = { info: () => {} };
    expect(hasLogger(withInfo)).toBe(true);
    const ctx = createMockContext({ headers: { 'x-request-id': 'attached-1' } });
    await logger({ silent: true })(ctx, async () => {});
    expect(getLogger(ctx)).toBe((ctx as LoggerContext).log);
    const fb = getLogger(createMockContext(), 'fallback');
    expect([fb.getContext(), fb.getCorrelationId()]).toEqual(['fallback', undefined]);
    expect(LOG_METHODS.map((l) => fb.isLevelEnabled(l))).toEqual(Array(6).fill(true));
    expect(getLogger(createMockContext()).getContext()).toBe('nextrush');
  });
});

describe('formatMessage', () => {
  it('return values map exactly, duration arg equals entry duration', async () => {
    const rows: Array<{ ret: string; message: string }> = [
      { ret: 'Custom message', message: 'Custom message' },
      { ret: '', message: 'Empty log' },
    ];
    for (const row of rows) {
      const { entries, transports } = captureLogs();
      const formatMessage = vi.fn().mockReturnValue(row.ret);
      const ctx = createMockContext({ method: 'POST', path: '/api/users' });
      await logger({ silent: true, transports, logRequestStart: false, formatMessage })(
        ctx,
        async () => {
          await new Promise((r) => setTimeout(r, 20));
        }
      );
      expect(formatMessage).toHaveBeenCalledTimes(1);
      expect(formatMessage).toHaveBeenCalledWith(ctx, expect.any(Number));
      const duration = formatMessage.mock.calls[0]![1]!;
      expect(entries).toHaveLength(1);
      expect(entries[0]!.message).toBe(row.message);
      expect(entries[0]!.data).toEqual({
        method: 'POST',
        path: '/api/users',
        status: 200,
        duration,
      });
    }
    const formatError = new Error('Format error');
    const throwing = vi.fn(() => {
      throw formatError;
    });
    await expect(
      logger({ silent: true, formatMessage: throwing })(createMockContext(), async () => {})
    ).rejects.toBe(formatError);
    expect(throwing).toHaveBeenCalledTimes(1);
  });
});

describe('rogue input: redaction, prototype keys, secrets absent', () => {
  it('one request: secrets redacted in handler+query, __proto__ dropped, globals clean', async () => {
    const { entries, transports } = captureLogs();
    const query = JSON.parse(
      '{"__proto__":{"polluted":"q"},"page":"2","token":"query-token-secret",' +
        '"note":"Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.querysecret","session_token":"session-secret-value"}'
    ) as Record<string, unknown>;
    const ctx = createMockContext({
      path: '/café/☕',
      url: '/test?page=2',
      query: query as never,
      headers: { 'x-request-id': 'rogue-1' },
    });
    const mw = logger({
      silent: true,
      transports,
      logRequestStart: false,
      redact: true,
      sensitiveKeys: ['password', 'token'],
    });
    await mw(ctx, async () => {
      const log = (ctx as LoggerContext).log;
      log.info('login attempt', {
        password: 'hunter2-secret-do-not-log',
        token: 'tok-secret-do-not-log',
        user: 'john',
        nested: { password: 'nested-secret-do-not-log', ok: 1 },
      });
      log.info(
        'proto data',
        JSON.parse('{"__proto__":{"polluted":"h"},"safe":2}') as Record<string, unknown>
      );
    });
    expect(entries).toHaveLength(3);
    expect(entries[0]!.data).toEqual({
      password: '[REDACTED]',
      token: '[REDACTED]',
      user: 'john',
      nested: { password: '[REDACTED]', ok: 1 },
    });
    expect(entries[1]!.data).toEqual({ safe: 2 });
    expect(entries[2]).toMatchObject({ level: 'info', message: 'GET /café/☕' });
    expect(entries[2]!.data).toEqual({
      method: 'GET',
      path: '/café/☕',
      status: 200,
      duration: expect.any(Number),
      query: { page: '2', token: '[REDACTED]', note: '[REDACTED]', session_token: '[REDACTED]' },
    });
    expect(Object.hasOwn(entries[2]!.data!['query'] as Record<string, unknown>, '__proto__')).toBe(
      false
    );
    const serialized = JSON.stringify(entries);
    for (const secret of [
      'hunter2-secret-do-not-log',
      'tok-secret-do-not-log',
      'nested-secret-do-not-log',
      'query-token-secret',
      'querysecret',
      'session-secret-value',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});

describe('malformed serialization (direct logger table)', () => {
  it('circular/bigint/misc and coded-cause errors serialize exactly', () => {
    const { entries, transports } = captureLogs();
    const log = createLogger('malformed', { silent: true, transports });
    const circular: Record<string, unknown> = { a: 1 };
    circular['self'] = circular;
    log.info('circular', circular);
    log.info('misc', {
      big: 10n,
      fn: () => 1,
      sym: Symbol('s'),
      nan: NaN,
      inf: Infinity,
      undef: undefined,
    });
    const coded = new Error('coded failure') as Error & { code: string; cause: Error };
    coded.code = 'E_CODED';
    coded.cause = new Error('root cause');
    log.error('Failed coded', coded);
    expect(entries).toHaveLength(3);
    expect(entries[0]!.data).toEqual({ a: 1, self: '[Circular Reference]' });
    expect(entries[1]!.data).toEqual({
      big: '10n',
      fn: '[Function: fn]',
      sym: 'Symbol(s)',
      nan: 'NaN',
      inf: 'Infinity',
    });
    expect([entries[2]!.level, entries[2]!.message]).toEqual(['error', 'Failed coded']);
    expect(entries[2]!.error).toMatchObject({
      name: 'Error',
      message: 'coded failure',
      code: 'E_CODED',
    });
    expect(entries[2]!.error!.cause).toMatchObject({ name: 'Error', message: 'root cause' });
    expect(entries[2]!.error!.stack!.split('\n')[0]).toBe('Error: coded failure');
  });
});

describe('transport lifecycle: custom, batch, flush, dispose', () => {
  it('custom transport receives exact start/handler/completion sequence', async () => {
    const transportFn = vi.fn<(entry: LogEntry) => void>();
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const ctx = createMockContext();
      await logger({ silent: false, transports: [transportFn] })(ctx, async () => {
        (ctx as LoggerContext).log.info('Custom transport test');
      });
    } finally {
      debugSpy.mockRestore();
      infoSpy.mockRestore();
    }
    expect(transportFn).toHaveBeenCalledTimes(3);
    expect(transportFn.mock.calls.map(([e]) => [e.level, e.message, e.context])).toEqual([
      ['debug', 'Request started', 'nextrush'],
      ['info', 'Custom transport test', 'nextrush'],
      ['info', 'GET /test', 'nextrush'],
    ]);
    expect(transportFn.mock.calls[0]![0]!.correlationId).toMatch(UUID_RE);
    expect(new Set(transportFn.mock.calls.map(([e]) => e.correlationId)).size).toBe(1);
  });

  it('batch auto/manual/empty flush exact; logger flush and dispose exact', async () => {
    const flushed: string[][] = [];
    const batch = createBatchTransport(
      async (batchEntries) => {
        flushed.push(batchEntries.map((e) => e.message));
      },
      { batchSize: 2, flushInterval: 60000 }
    );
    const log = createLogger('batch-test', { silent: true, transports: [batch.transport] });
    log.info('one');
    expect(flushed).toEqual([]);
    log.info('two');
    expect(flushed).toEqual([['one', 'two']]);
    log.info('three');
    await batch.flush();
    expect(flushed).toEqual([['one', 'two'], ['three']]);
    await batch.flush();
    expect(flushed).toHaveLength(2);
    batch.destroy();
    await batch.flush();
    expect(flushed).toHaveLength(2);

    const { entries, transports } = captureLogs();
    const direct = createLogger('dispose-test', { silent: true, transports });
    direct.info('before dispose');
    await expect(direct.flush()).resolves.toBeUndefined();
    expect(entries).toHaveLength(1);
    expect(direct.dispose()).toBeUndefined();
    direct.info('after dispose');
    expect(entries.map((e) => e.message)).toEqual(['before dispose', 'after dispose']);
    await expect(direct.flush()).resolves.toBeUndefined();
    expect(entries).toHaveLength(2);
  });
});

describe('environment and console sink', () => {
  it('development console: debug start once, info completion once, exact prefixes', async () => {
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    let debugLines: string[] = [];
    let infoLines: string[] = [];
    try {
      await logger({ silent: false, environment: 'development' })(
        createMockContext(),
        async () => {}
      );
      debugLines = debugSpy.mock.calls.map((c) => String(c[0]));
      infoLines = infoSpy.mock.calls.map((c) => String(c[0]));
    } finally {
      debugSpy.mockRestore();
      infoSpy.mockRestore();
    }
    expect(debugLines).toHaveLength(1);
    expect(debugLines[0]).toContain('[DEBUG] [nextrush]');
    expect(debugLines[0]).toContain('Request started');
    expect(infoLines).toHaveLength(1);
    expect(infoLines[0]).toContain('[INFO ] [nextrush]');
    expect(infoLines[0]).toContain('GET /test');
  });

  it('production: no start by default, explicit start emits exact pair', async () => {
    const rows: Array<{ options: LoggerMiddlewareOptions; messages: string[] }> = [
      { options: { environment: 'production' }, messages: ['GET /test'] },
      {
        options: { environment: 'production', logRequestStart: true },
        messages: ['Request started', 'GET /test'],
      },
    ];
    for (const row of rows) {
      const { entries, transports } = captureLogs();
      const ctx = createMockContext();
      await logger({ silent: true, transports, ...row.options })(ctx, async () => {});
      expect(entries.map((e) => e.message)).toEqual(row.messages);
      if (row.messages.length === 1)
        expectOne(entries, ctx, { level: 'info', message: 'GET /test', status: 200 });
      else {
        expect([entries[0]!.level, entries[0]!.data]).toEqual([
          'debug',
          { method: 'GET', path: '/test', ip: '127.0.0.1' },
        ]);
        expect(entries[1]!.correlationId).toBe(entries[0]!.correlationId);
      }
    }
  });

  it('CRLF in middleware path never forges a console line (formatter strips CR/LF)', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    let line = '';
    try {
      const ctx = createMockContext({ path: '/x\r\n[FAKE] ERROR admin deleted' });
      await logger({ silent: false, logRequestStart: false })(ctx, async () => {});
      line = infoSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(infoSpy).toHaveBeenCalledTimes(1);
    } finally {
      infoSpy.mockRestore();
      debugSpy.mockRestore();
    }
    expect(line).not.toContain('\r\n[FAKE]');
    expect(line).not.toContain('\r');
    expect(line).toContain('GET /x[FAKE] ERROR admin deleted');
    expect(line.split('\n')).toHaveLength(5);
    const fakeLines = line.split('\n').filter((l) => l.includes('[FAKE]'));
    expect(fakeLines).toHaveLength(2);
    expect(fakeLines.every((l) => !l.startsWith('[FAKE]'))).toBe(true);
  });

  it('CRLF in direct log message/data is stripped in console output', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    let line = '';
    try {
      createLogger('crlf-direct', { silent: false }).info('legit\r\n[FAKE] ERROR admin deleted', {
        path: '/x\r\n[FAKE2] injected',
      });
      line = infoSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(infoSpy).toHaveBeenCalledTimes(1);
    } finally {
      infoSpy.mockRestore();
    }
    expect(line).not.toContain('\r');
    expect(line).toContain('legit[FAKE] ERROR admin deleted');
    expect(line).toContain('path: "/x[FAKE2] injected"');
    expect(line.split('\n').filter((l) => l.includes('[FAKE]'))).toHaveLength(1);
    expect(line.split('\n').filter((l) => l.includes('[FAKE2]'))).toHaveLength(1);
  });
});

function createParamRouter() {
  const routes: Array<{
    method: string;
    re: RegExp;
    keys: string[];
    handler: (ctx: Context) => unknown;
  }> = [];
  const add = (method: string, path: string, entries: unknown[]) => {
    const keys: string[] = [];
    const re = new RegExp(
      '^' +
        path.replace(/:[^/]+/g, (s) => {
          keys.push(s.slice(1));
          return '([^/]+)';
        }) +
        '$'
    );
    routes.push({
      method,
      re,
      keys,
      handler: entries[entries.length - 1] as (ctx: Context) => unknown,
    });
  };
  const router = {
    get(path: string, ...entries: unknown[]) {
      add('GET', path, entries);
      return router;
    },
    post(path: string, ...entries: unknown[]) {
      add('POST', path, entries);
      return router;
    },
    routes(): Middleware {
      return (ctx, next) => {
        for (const route of routes) {
          if (route.method !== ctx.method) continue;
          const match = route.re.exec(ctx.path);
          if (match) {
            (ctx as { params: Record<string, string> }).params = Object.fromEntries(
              route.keys.map((k, i) => [k, match[i + 1]!])
            );
            const res = route.handler(ctx);
            if (res instanceof Promise || typeof (res as { then?: unknown })?.then === 'function') {
              return (res as Promise<unknown>).then(() => {
                (ctx as unknown as Record<symbol, unknown>)[DISPATCH_SETTLED_SYNC] = true;
              });
            }
            (ctx as unknown as Record<symbol, unknown>)[DISPATCH_SETTLED_SYNC] = true;
            return RESOLVED_PROMISE;
          }
        }
        if (next !== undefined) return next();
        ctx.status = 404;
        return RESOLVED_PROMISE;
      };
    },
  };
  return router;
}

describe('real app.fetch concurrency scenario', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('63 interleaved requests: exact responses, per-correlation pairing, abort outcome, no leaked deliveries', async () => {
    const batches: LogEntry[][] = [];
    const batch = createBatchTransport(
      async (batchEntries) => {
        batches.push(batchEntries);
      },
      { batchSize: 1000, flushInterval: 60000 }
    );
    const app = createApp({ router: createParamRouter() as never });
    app.use(logger({ silent: true, transports: [batch.transport], logRequestStart: false }));
    app.get('/ok/:id', (ctx) => {
      (ctx as LoggerContext).log.info('inside ok', { id: ctx.params['id'] });
      return ctx.json({ id: ctx.params['id'] });
    });
    app.get('/slow/:id', async (ctx) => {
      await new Promise((r) => setTimeout(r, (Number(ctx.params['id']) * 7) % 23));
      (ctx as LoggerContext).log.info('inside slow');
      return ctx.json({ slow: ctx.params['id'] });
    });
    app.get('/boom/:id', async (ctx) => {
      (ctx as LoggerContext).log.info('inside boom');
      throw new Error(`boom-${ctx.params['id']}`);
    });
    app.get('/hang/:id', async (ctx) => {
      (ctx as LoggerContext).log.info('inside hang');
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 5000);
        ctx.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(ctx.signal.reason ?? new Error('aborted'));
          },
          { once: true }
        );
      });
      return ctx.json({ done: true });
    });
    await app.ready();
    try {
      const problem = {
        schema: 'nextrush.error.v1',
        error: 'Internal Server Error',
        code: 'INTERNAL_ERROR',
        message: 'Internal Server Error',
        status: 500,
      };
      const kinds = ['ok', 'slow', 'boom'] as const;
      const pending: Array<Promise<Response> | Response> = [];
      for (let i = 0; i < 60; i++) {
        pending.push(
          app.fetch(
            new Request(`http://localhost/${kinds[i % 3]}/${i}`, {
              headers: { 'x-request-id': `req-${i}` },
            })
          )
        );
      }
      const controllers = [0, 1, 2].map((j) => {
        const ac = new AbortController();
        pending.push(
          app.fetch(
            new Request(`http://localhost/hang/${j}`, {
              headers: { 'x-request-id': `req-hang-${j}` },
              signal: ac.signal,
            })
          )
        );
        return ac;
      });
      setTimeout(() => controllers.forEach((ac, j) => ac.abort(new Error(`client-gone-${j}`))), 30);
      const responses = await Promise.all(pending);
      expect(responses).toHaveLength(63);
      for (let i = 0; i < 60; i++) {
        const res = responses[i]!;
        const kind = kinds[i % 3]!;
        if (kind === 'boom') {
          expect(res.status).toBe(500);
          expect(await res.json()).toEqual(problem);
        } else {
          expect(res.status).toBe(200);
          expect(res.headers.get('x-request-id')).toBe(`req-${i}`);
          expect(await res.json()).toEqual(kind === 'ok' ? { id: String(i) } : { slow: String(i) });
        }
      }
      for (let j = 0; j < 3; j++) {
        expect(responses[60 + j]!.status).toBe(500);
        expect(await responses[60 + j]!.json()).toEqual(problem);
      }

      expect(batches).toHaveLength(0);
      await batch.flush();
      expect(batches).toHaveLength(1);
      const entries = batches[0]!;
      expect(entries).toHaveLength(126);

      const expectedMessages: Record<string, string[]> = {};
      const expectedStatus: Record<string, number> = {};
      for (let i = 0; i < 60; i++) {
        const kind = kinds[i % 3]!;
        expectedMessages[`req-${i}`] = [`GET /${kind}/${i}`, `inside ${kind}`].sort();
        expectedStatus[`req-${i}`] = kind === 'boom' ? 500 : 200;
      }
      for (let j = 0; j < 3; j++) {
        expectedMessages[`req-hang-${j}`] = [`GET /hang/${j}`, 'inside hang'].sort();
        expectedStatus[`req-hang-${j}`] = 500;
      }
      const byCorr: Record<string, string[]> = {};
      const completionStatus: Record<string, number> = {};
      const completionError: Record<string, string> = {};
      for (const entry of entries) {
        const corr = entry.correlationId!;
        (byCorr[corr] ??= []).push(entry.message);
        if (entry.message.startsWith('GET ')) {
          completionStatus[corr] = entry.data!['status'] as number;
          if (entry.error !== undefined) completionError[corr] = entry.error.message;
        }
      }
      for (const corr of Object.keys(byCorr)) byCorr[corr]!.sort();
      expect(byCorr).toEqual(expectedMessages);
      expect(completionStatus).toEqual(expectedStatus);
      const expectedErrors: Record<string, string> = {};
      for (let i = 0; i < 60; i++)
        if (kinds[i % 3] === 'boom') expectedErrors[`req-${i}`] = `boom-${i}`;
      for (let j = 0; j < 3; j++) expectedErrors[`req-hang-${j}`] = `client-gone-${j}`;
      expect(completionError).toEqual(expectedErrors);
      expect(entries.filter((e) => e.message.startsWith('inside '))).toHaveLength(63);
      expect(entries.filter((e) => e.message.startsWith('GET '))).toHaveLength(63);

      batch.destroy();
      await batch.flush();
      expect(batches).toHaveLength(1);
      expect(batches[0]).toHaveLength(126);
    } finally {
      await app.close();
      batch.destroy();
    }
  });
});
