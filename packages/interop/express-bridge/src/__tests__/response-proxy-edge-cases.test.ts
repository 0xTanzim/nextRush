import type { Context } from '@nextrush/types';
import { GET_RESPONSE_HEADER_KEY, REMOVE_RESPONSE_HEADER_KEY } from '@nextrush/http-codec/symbols';
import { describe, expect, it, vi } from 'vitest';
import { UnsupportedExpressApiError } from '../errors';
import { createResponseProxy } from '../response-proxy';

function createStubCtx(partial: Partial<Context> = {}): Context {
  const state: Record<string, unknown> = {};
  const headers: Record<string, string | string[]> = {};
  return {
    method: 'GET',
    url: '/',
    path: '/',
    query: {},
    headers,
    ip: '127.0.0.1',
    body: undefined,
    params: {},
    status: 200,
    state,
    cookies: {} as never,
    raw: { req: {}, res: {} },
    runtime: 'node',
    platform: undefined,
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    throw: vi.fn(() => {
      throw new Error('stub');
    }),
    assert: vi.fn(),
    set: vi.fn((field: string, value: string | number | string[]) => {
      headers[field.toLowerCase()] = Array.isArray(value) ? value : String(value);
    }),
    get: vi.fn((field: string) => {
      const value = headers[field.toLowerCase()];
      return typeof value === 'string' ? value : undefined;
    }),
    next: vi.fn(),
    responded: false,
    bodySource: {} as never,
    signal: new AbortController().signal,
    sendStream: vi.fn(),
    stream: vi.fn(),
    sse: vi.fn(),
    ndjson: vi.fn(),
    readBody: vi.fn(),
    ...partial,
  } as Context;
}

function createRawRes() {
  const sentHeaders = new Map<string, unknown>();
  return {
    sentHeaders,
    statusCode: 200,
    headersSent: false,
    setHeader: vi.fn((name: string, value: unknown) => {
      sentHeaders.set(name.toLowerCase(), value);
    }),
    getHeader: vi.fn((name: string) => sentHeaders.get(name.toLowerCase())),
    removeHeader: vi.fn((name: string) => {
      sentHeaders.delete(name.toLowerCase());
    }),
    write: vi.fn(() => true),
    end: vi.fn(),
    writeHead: vi.fn(function (this: unknown) {
      return this;
    }),
  };
}

describe('response proxy header store parity and edge cases', () => {
  it('prefers GET_RESPONSE_HEADER_KEY and REMOVE_RESPONSE_HEADER_KEY hooks when present on ctx', () => {
    const store = new Map<string, unknown>();
    const c = createStubCtx({
      set: vi.fn((name: string, value: string | number | string[]) => {
        store.set(name.toLowerCase(), value);
      }),
    });
    const getHook = vi.fn((name: string) => store.get(name.toLowerCase()));
    const removeHook = vi.fn((name: string) => {
      store.delete(name.toLowerCase());
    });
    (c as unknown as Record<symbol, unknown>)[GET_RESPONSE_HEADER_KEY] = getHook;
    (c as unknown as Record<symbol, unknown>)[REMOVE_RESPONSE_HEADER_KEY] = removeHook;

    const raw = createRawRes();
    const res = createResponseProxy({ ctx: c, rawRes: raw, onTerminal: vi.fn() }) as {
      setHeader(name: string, value: string): unknown;
      getHeader(name: string): unknown;
      removeHeader(name: string): unknown;
      end(): unknown;
    };

    res.setHeader('X-Secret', 'leaked');
    res.setHeader('X-Keep', 'yes');
    expect(res.getHeader('x-secret')).toBe('leaked');
    expect(getHook).toHaveBeenCalledWith('x-secret');

    res.removeHeader('X-Secret');
    expect(removeHook).toHaveBeenCalledWith('X-Secret');
    expect(res.getHeader('x-secret')).toBeUndefined();
    expect(res.getHeader('x-keep')).toBe('yes');
    expect(raw.removeHeader).not.toHaveBeenCalled();

    res.end();
    expect(raw.setHeader).toHaveBeenCalledTimes(1);
    expect(raw.setHeader).toHaveBeenCalledWith('X-Keep', 'yes');
  });

  it('handles writeHead with object headers, array headers, statusMessage, and override skipping', () => {
    const c = createStubCtx();
    const raw = createRawRes();
    const res = createResponseProxy({ ctx: c, rawRes: raw, onTerminal: vi.fn() }) as {
      status(code: number): typeof res;
      setHeader(name: string, value: unknown): typeof res;
      writeHead(...args: unknown[]): unknown;
      write(chunk: string): unknown;
      end(): unknown;
    };

    res.status(202).setHeader('X-Pending', '1').setHeader('X-Override', 'old');
    const returned = res.writeHead(201, 'Created', {
      'X-Override': 'new',
      'X-Count': 42,
      'X-Flag': true,
      'X-Skip': undefined,
      'X-Arr': ['a', undefined, { toString: () => 'b' }],
      'X-Empty': Symbol('ignored'),
    });

    expect(returned).toBe(res);
    expect(c.status).toBe(201);
    expect(raw.statusCode).toBe(201);
    expect(raw.setHeader).toHaveBeenCalledWith('X-Pending', '1');
    expect(raw.setHeader).not.toHaveBeenCalledWith('X-Override', 'old');
    expect(c.set).toHaveBeenCalledWith('X-Count', '42');
    expect(c.set).toHaveBeenCalledWith('X-Flag', 'true');
    expect(c.set).toHaveBeenCalledWith('X-Arr', ['a', 'b']);

    raw.setHeader.mockClear();
    res.write('chunk');
    res.end();
    expect(raw.setHeader).not.toHaveBeenCalled();
  });

  it('supports writeHead with flat array headers and missing raw writeHead/write', () => {
    const c = createStubCtx();
    const raw = createRawRes() as Record<string, unknown>;
    delete raw.writeHead;
    delete raw.write;

    const res = createResponseProxy({ ctx: c, rawRes: raw, onTerminal: vi.fn() }) as {
      write: unknown;
      writeHead(...args: unknown[]): unknown;
    };

    expect(res.write).toBeUndefined();
    const out = res.writeHead(204, ['X-Pair', 'val', 'X-Ignored', undefined, 'X-Big', 5n]);
    expect(out).toBeUndefined();
    expect(c.status).toBe(204);
    expect(c.set).toHaveBeenCalledWith('X-Pair', 'val');
    expect(c.set).toHaveBeenCalledWith('X-Big', '5');
  });

  it('skips flushing pending headers when rawRes.headersSent is already true', () => {
    const c = createStubCtx();
    const raw = createRawRes();
    raw.headersSent = true;
    const res = createResponseProxy({ ctx: c, rawRes: raw, onTerminal: vi.fn() }) as {
      status(code: number): typeof res;
      setHeader(name: string, value: string): typeof res;
      end(): unknown;
    };

    res.status(418).setHeader('X-Late', 'nope');
    res.end();
    expect(raw.statusCode).toBe(200);
    expect(raw.setHeader).not.toHaveBeenCalled();
  });

  it('accumulates multiple Set-Cookie headers across repeated res.cookie() calls', () => {
    const c = createStubCtx();
    const raw = createRawRes();
    const res = createResponseProxy({ ctx: c, rawRes: raw, onTerminal: vi.fn() }) as {
      cookie(name: string, value: string): typeof res;
      end(): unknown;
    };

    res.cookie('a', '1').cookie('b', '2').cookie('c', '3');
    res.end();

    expect(raw.setHeader).toHaveBeenCalledWith('Set-Cookie', ['a=1; Path=/', 'b=2; Path=/', 'c=3; Path=/']);
  });

  it('flushes pending headers on res.write() before writeHead is called', () => {
    const c = createStubCtx();
    const raw = createRawRes();
    const res = createResponseProxy({ ctx: c, rawRes: raw, onTerminal: vi.fn() }) as {
      setHeader(name: string, value: string): unknown;
      write(chunk: string): unknown;
      end(): unknown;
    };

    res.setHeader('X-Stream', 'yes');
    res.write('part-1');
    expect(raw.setHeader).toHaveBeenCalledWith('X-Stream', 'yes');
    expect(raw.write).toHaveBeenCalledWith('part-1');
    res.end();
  });

  it('handles safe/unsafe state keys and defineProperty edge cases', () => {
    const c = createStubCtx();
    const raw = createRawRes();
    const res = createResponseProxy({ ctx: c, rawRes: raw, onTerminal: vi.fn() }) as Record<
      string,
      unknown
    >;

    res['__proto__'] = { bad: true };
    res.customProp = 'hello';
    expect(c.state.customProp).toBe('hello');
    expect(({} as Record<string, unknown>).bad).toBeUndefined();

    expect(() => Object.defineProperty(res, 'render', { value: () => {} })).toThrow(
      UnsupportedExpressApiError
    );
    expect(Reflect.defineProperty(res, '__proto__', { value: { bad: true } })).toBe(false);
    function customWriteHead(): void {}
    expect(Reflect.defineProperty(res, 'writeHead', { value: customWriteHead })).toBe(true);
    expect(raw.writeHead).toBe(customWriteHead);
  });

  it('ignores removeHeader when neither ctx hook nor raw.removeHeader exists', () => {
    const c = createStubCtx();
    const raw = createRawRes() as Record<string, unknown>;
    delete raw.removeHeader;
    const res = createResponseProxy({ ctx: c, rawRes: raw, onTerminal: vi.fn() }) as {
      removeHeader(name: string): unknown;
    };
    expect(res.removeHeader('X-Missing')).toBe(res);
  });
});
