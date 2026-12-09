import { describe, expect, it, vi } from 'vitest';
import { WebContextBase } from '../web-context-base';
import type { WebStreamRunners } from '../web-context-base';

class TestContext extends WebContextBase {
  constructor(request: Request) {
    super(request, '', 'bun', {
      runTextStream: async () => undefined,
      runSSEStream: async () => undefined,
      runNDJSONStream: async () => undefined,
    } satisfies WebStreamRunners);
  }
}

interface CountingRequest {
  readonly request: Request;
  headerReads: () => number;
  headerOperations: () => number;
}

function countingRequest(target = '/path?a=1'): CountingRequest {
  const real = new Headers({ 'x-a': '1', 'user-agent': 'curl/8' });
  let headerReads = 0;
  let headerOperations = 0;
  const counting = new Proxy(real, {
    get(target_, prop) {
      if (typeof prop === 'string') headerOperations += 1;
      const value = Reflect.get(target_, prop, target_);
      return typeof value === 'function' ? value.bind(target_) : value;
    },
  });

  const request = {
    method: 'GET',
    url: `http://localhost${target}`,
    signal: new AbortController().signal,
    body: null,
    get headers(): Headers {
      headerReads += 1;
      return counting as Headers;
    },
  } as unknown as Request;

  return {
    request,
    headerReads: () => headerReads,
    headerOperations: () => headerOperations,
  };
}

describe('constructing a Web context does no work the handler did not ask for', () => {
  it('reads no incoming header', () => {
    const counting = countingRequest();
    new TestContext(counting.request);

    expect(counting.headerReads()).toBe(0);
    expect(counting.headerOperations()).toBe(0);
  });

  it('constructs no URL', () => {
    const counting = countingRequest('/files/archive.tar.gz?a=1&b=2');
    const RealURL = globalThis.URL;
    let constructed = 0;

    class CountingURL extends RealURL {
      constructor(...args: ConstructorParameters<typeof URL>) {
        super(...args);
        constructed += 1;
      }
    }

    globalThis.URL = CountingURL as unknown as typeof URL;
    try {
      const ctx = new TestContext(counting.request);
      expect(ctx.path).toBe('/files/archive.tar.gz');
      expect(ctx.query).toEqual({ a: '1', b: '2' });
    } finally {
      globalThis.URL = RealURL;
    }

    expect(constructed).toBe(0);
  });

  it('parses the query on the first read only, then reuses that bag', () => {
    const counting = countingRequest('/search?q=%41&n=1');
    const decode = vi.spyOn(globalThis, 'decodeURIComponent');
    try {
      const ctx = new TestContext(counting.request);
      expect(decode).not.toHaveBeenCalled();

      const first = ctx.query;
      expect(first).toEqual({ q: 'A', n: '1' });
      expect(decode).toHaveBeenCalledTimes(1);

      expect(ctx.query).toBe(first);
      expect(decode).toHaveBeenCalledTimes(1);
    } finally {
      decode.mockRestore();
    }
  });
});

describe('reading what a handler asked for is the only reason the work happens', () => {
  it('a single-name lookup reads the platform headers directly', () => {
    const counting = countingRequest();
    const ctx = new TestContext(counting.request);

    expect(ctx.get('X-A')).toBe('1');
    expect(counting.headerReads()).toBe(1);
    expect(counting.headerOperations()).toBe(1);
  });

  it('the header record materialises once and keeps its prototype-less shape', () => {
    const counting = countingRequest();
    const ctx = new TestContext(counting.request);

    const record = ctx.headers;
    expect(ctx.headers).toBe(record);
    expect(Object.getPrototypeOf(record)?.hasOwnProperty).toBeUndefined();
    expect(record['x-a']).toBe('1');
    expect(record['user-agent']).toBe('curl/8');
    expect(counting.headerReads()).toBe(1);
  });

  it('keeps set-cookie as an array in the record and its first value through get()', () => {
    const headers = new Headers();
    headers.append('set-cookie', 'a=1; Path=/');
    headers.append('set-cookie', 'b=2; Path=/');
    const request = {
      method: 'GET',
      url: 'http://localhost/',
      signal: new AbortController().signal,
      body: null,
      headers,
    } as unknown as Request;

    const ctx = new TestContext(request);
    expect(ctx.get('SET-COOKIE')).toBe('a=1; Path=/');
    expect(ctx.headers['set-cookie']).toEqual(['a=1; Path=/', 'b=2; Path=/']);
  });
});
