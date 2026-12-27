import { describe, expect, it, vi } from 'vitest';
import { HttpError } from '@nextrush/errors';
import { WebContextBase } from '../web-context-base';
import type { WebStreamRunners } from '../web-context-base';

class TestContext extends WebContextBase {
  constructor(
    request: Request,
    ip = '',
    streamRunners?: Partial<WebStreamRunners>,
    knownMethod?: 'GET' | 'POST',
    knownPath?: string
  ) {
    super(
      request,
      ip,
      'bun',
      {
        runTextStream: streamRunners?.runTextStream ?? (async () => undefined),
        runSSEStream: streamRunners?.runSSEStream ?? (async () => undefined),
        runNDJSONStream: streamRunners?.runNDJSONStream ?? (async () => undefined),
      },
      undefined,
      undefined,
      knownMethod,
      knownPath
    );
  }
}

function makeContext(init?: RequestInit & { url?: string }): TestContext {
  const { url = 'http://localhost/path?a=1', ...rest } = init ?? {};
  return new TestContext(new Request(url, rest));
}

function rawTargetRequest(target: string): Request {
  return {
    method: 'GET',
    url: `http://localhost${target}`,
    headers: new Headers(),
  } as unknown as Request;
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

function countUrlConstructions(fn: () => void): number {
  const OriginalURL = globalThis.URL;
  let count = 0;
  class CountingURL extends OriginalURL {
    constructor(...args: ConstructorParameters<typeof OriginalURL>) {
      super(...args);
      count++;
    }
  }
  (globalThis as { URL: typeof URL }).URL = CountingURL as unknown as typeof URL;
  try {
    fn();
  } finally {
    (globalThis as { URL: typeof URL }).URL = OriginalURL;
  }
  return count;
}

describe('WebContextBase — the request target is read, not re-derived', () => {
  it('publishes a dot segment instead of resolving it', () => {
    const ctx = new TestContext(rawTargetRequest('/files/../admin?x=1'));
    expect(ctx.path).toBe('/files/../admin');
    expect(ctx.originalPath).toBe('/files/../admin');
    expect(ctx.url).toBe('/files/../admin?x=1');
    expect(ctx.query).toEqual({ x: '1' });
  });

  it('publishes a percent-encoded dot segment verbatim', () => {
    const ctx = new TestContext(rawTargetRequest('/files/%2e%2e/admin'));
    expect(ctx.path).toBe('/files/%2e%2e/admin');
    expect(ctx.originalPath).toBe('/files/%2e%2e/admin');
  });

  it('derives path, url and query with no URL construction per request', () => {
    const ctx = new TestContext(rawTargetRequest('/users/5?x=1&y=2'));
    expect(ctx.path).toBe('/users/5');
    expect(ctx.url).toBe('/users/5?x=1&y=2');
    expect(ctx.query).toEqual({ x: '1', y: '2' });

    const constructions = countUrlConstructions(() => {
      new TestContext(rawTargetRequest('/users/5?x=1&y=2'));
    });
    expect(constructions).toBe(0);
  });
});

describe('WebContextBase — construction', () => {
  it('parses method, url, path, and query from the request', () => {
    const ctx = makeContext({ method: 'post', url: 'http://localhost/users/5?x=1&y=2' });
    expect(ctx.method).toBe('POST');
    expect(ctx.path).toBe('/users/5');
    expect(ctx.url).toBe('/users/5?x=1&y=2');
    expect(ctx.query).toEqual({ x: '1', y: '2' });
    expect(ctx.query).toBe(ctx.query);
  });

  it('converts headers to a record', () => {
    const ctx = makeContext({ headers: { 'X-Custom': 'val' } });
    expect(ctx.get('x-custom')).toBe('val');
    expect(ctx.headers).toBe(ctx.headers);
    expect(Object.getPrototypeOf(ctx.headers)?.hasOwnProperty).toBeUndefined();
  });

  it('uses the ip and runtime passed by the subclass', () => {
    const ctx = new TestContext(new Request('http://localhost/'), '10.0.0.1');
    expect(ctx.ip).toBe('10.0.0.1');
    expect(ctx.runtime).toBe('bun');
  });

  it('creates an EmptyBodySource for GET (no-body method)', async () => {
    const ctx = makeContext({ method: 'GET' });
    expect(ctx.bodySource.contentLength).toBe(0);
    await expect(ctx.bodySource.text()).resolves.toBe('');
  });

  it('creates a WebBodySource for POST', async () => {
    const ctx = makeContext({ method: 'POST', body: 'hello' });
    await expect(ctx.bodySource.text()).resolves.toBe('hello');
  });

  it('reports the declared body length for a body-bearing request', () => {
    const ctx = makeContext({ method: 'POST', headers: { 'content-length': '5' }, body: 'hello' });
    expect(ctx.bodyLength).toBe(5);
  });

  it('reports no body length for a bodyless method or an undeclared body', () => {
    expect(makeContext({ method: 'GET' }).bodyLength).toBe(0);

    const undeclared = new TestContext(new Request('http://localhost/', { method: 'POST' }));
    expect(undeclared.bodyLength).toBeUndefined();
  });

  it('defaults params to the shared frozen empty object and status to 200', () => {
    const ctx = makeContext();
    expect(ctx.params).toEqual({});
    expect(ctx.status).toBe(200);
    expect(ctx.state).toEqual({});
  });

  it('enforces readonly ctx.method at runtime (Web Request.method semantics)', () => {
    const ctx = makeContext({ method: 'GET' });
    expect(() => {
      (ctx as { method: string }).method = 'POST';
    }).toThrow(TypeError);
    expect(ctx.method).toBe('GET');
  });
});

describe('WebContextBase — response methods', () => {
  it('json() sets status/content-type and serializes the body', () => {
    const ctx = makeContext();
    ctx.status = 201;
    ctx.json({ ok: true });
    const res = ctx.getResponse();
    expect(res.status).toBe(201);
    expect(res.headers.get('content-type')).toBe('application/json');
  });

  it('send() writes a text body', () => {
    const ctx = makeContext();
    ctx.send('plain text');
    const res = ctx.getResponse();
    expect(res.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
  });

  it('html() writes an HTML body', () => {
    const ctx = makeContext();
    ctx.html('<b>hi</b>');
    const res = ctx.getResponse();
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
  });

  it('redirect() defaults to 302 with a Location header', () => {
    const ctx = makeContext();
    ctx.redirect('/next');
    const res = ctx.getResponse();
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/next');
  });

  it('set()/get() round-trip a header', () => {
    const ctx = makeContext();
    ctx.set('X-Trace', 'abc');
    expect(ctx.getResponse().headers.get('x-trace')).toBe('abc');
  });

  it('responded/markResponded reflect the builder state', () => {
    const ctx = makeContext();
    expect(ctx.responded).toBe(false);
    ctx.markResponded();
    expect(ctx.responded).toBe(true);
  });
});

describe('WebContextBase — raw, signal, and streaming', () => {
  it('ctx.raw is lazily built and memoized ({ req, res: undefined })', () => {
    const request = new Request('http://localhost/');
    const ctx = new TestContext(request);
    const raw1 = ctx.raw;
    const raw2 = ctx.raw;
    expect(raw1).toBe(raw2);
    expect(raw1.req).toBe(request);
    expect(raw1.res).toBeUndefined();
  });

  it('ctx.signal combines the request signal with a timeout controller', () => {
    const ctx = makeContext();
    const signal = ctx.signal;
    expect(signal.aborted).toBe(false);
  });

  it('triggerTimeout() aborts ctx.signal', () => {
    const ctx = makeContext();
    const signal = ctx.signal;
    ctx.triggerTimeout();
    expect(signal.aborted).toBe(true);
  });

  it('triggerTimeout() uses Error("Request timeout") as the abort reason', () => {
    const ctx = makeContext();
    const signal = ctx.signal;
    ctx.triggerTimeout();
    expect(signal.reason).toBeInstanceOf(Error);
    expect((signal.reason as Error).message).toBe('Request timeout');
  });

  it('aborts ctx.signal with the request reason when the client disconnects', () => {
    const client = new AbortController();
    const ctx = makeContext({ signal: client.signal });
    const signal = ctx.signal;
    expect(signal.aborted).toBe(false);

    const reason = new Error('client disconnected');
    client.abort(reason);

    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe(reason);
  });

  it('sendStream() marks the response committed and resolves', async () => {
    const ctx = makeContext();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    });
    await expect(ctx.sendStream(stream)).resolves.toBeUndefined();
    expect(ctx.responded).toBe(true);
  });

  it('stream()/sse()/ndjson() delegate to the injected stream runners', async () => {
    const runTextStream = vi.fn(async () => undefined);
    const runSSEStream = vi.fn(async () => undefined);
    const runNDJSONStream = vi.fn(async () => undefined);
    const ctx = new TestContext(new Request('http://localhost/'), '', {
      runTextStream,
      runSSEStream,
      runNDJSONStream,
    });

    const run = async (): Promise<void> => undefined;
    await ctx.stream(run);
    await ctx.sse(run);
    await ctx.ndjson(run);

    expect(runTextStream).toHaveBeenCalledWith(ctx, run);
    expect(runSSEStream).toHaveBeenCalledWith(ctx, run);
    expect(runNDJSONStream).toHaveBeenCalledWith(ctx, run);
  });
});

describe('WebContextBase — middleware and errors', () => {
  it('next() with no wired thunk resolves without throwing', async () => {
    const ctx = makeContext();
    await expect(ctx.next()).resolves.toBeUndefined();
  });

  it('setNext() wires the dispatch thunk that next() forwards to', async () => {
    const ctx = makeContext();
    const thunk = vi.fn(async () => undefined);
    ctx.setNext(thunk);
    await ctx.next();
    expect(thunk).toHaveBeenCalledTimes(1);
  });

  it('throw() throws an HttpError with the given status/message', () => {
    const ctx = makeContext();
    expect(() => ctx.throw(403, 'nope')).toThrow(HttpError);
  });

  it('assert() throws HttpError when the condition is falsy, and is a no-op when truthy', () => {
    const ctx = makeContext();
    expect(() => ctx.assert(true, 400)).not.toThrow();
    expect(() => ctx.assert(false, 400, 'bad')).toThrow(HttpError);
  });
});

describe('WebContextBase response arguments (RFC-048)', () => {
  it('applies a numeric status and records it on the context', async () => {
    const ctx = makeContext();

    ctx.json({ ok: true }, 201);

    expect(ctx.status).toBe(201);
    expect(ctx.getResponse().status).toBe(201);
    expect(await ctx.getResponse().text()).toBe('{"ok":true}');
  });

  it('applies an options status', () => {
    const ctx = makeContext();

    ctx.json({ ok: true }, { status: 202 });

    expect(ctx.getResponse().status).toBe(202);
  });

  it('keeps the carried status when the argument is omitted', () => {
    const ctx = makeContext();
    ctx.status = 201;

    ctx.json({ ok: true });

    expect(ctx.getResponse().status).toBe(201);
  });

  it('lets an explicit status beat a previously assigned status', () => {
    const ctx = makeContext();
    ctx.status = 200;

    ctx.json({ ok: true }, 201);

    expect(ctx.getResponse().status).toBe(201);
  });

  it('applies supplied headers and lets Content-Type win over the helper default', async () => {
    const ctx = makeContext();

    ctx.json(
      { ok: true },
      { status: 201, headers: { 'X-Trace': 't1', 'Content-Type': 'application/vnd.api+json' } }
    );

    const res = ctx.getResponse();
    expect(res.status).toBe(201);
    expect(res.headers.get('x-trace')).toBe('t1');
    expect(res.headers.get('content-type')).toBe('application/vnd.api+json');
  });

  it('applies the same argument to html() and send()', () => {
    const htmlCtx = makeContext();
    htmlCtx.html('<b>hi</b>', { status: 202 });
    expect(htmlCtx.getResponse().status).toBe(202);

    const sendCtx = makeContext();
    sendCtx.send('body', 203);
    expect(sendCtx.getResponse().status).toBe(203);
  });

  it('leaves the response uncommitted when the status is invalid', () => {
    const ctx = makeContext();

    expect(() => { ctx.json({ ok: true }, 600); }).toThrow(RangeError);
    expect(ctx.responded).toBe(false);
  });

  it('leaves the response uncommitted when Content-Length is supplied', () => {
    const ctx = makeContext();

    expect(() => {
      ctx.json({ ok: true }, { headers: { 'Content-Length': '10' } });
    }).toThrow(TypeError);
    expect(ctx.responded).toBe(false);
  });

  it('changes nothing when the response is already committed', async () => {
    const ctx = makeContext();
    ctx.json({ ok: true });

    ctx.json({ late: true }, { status: 500 });

    expect(ctx.status).toBe(200);
    expect(ctx.getResponse().status).toBe(200);
    expect(await ctx.getResponse().text()).toBe('{"ok":true}');
  });
});

describe('WebContextBase bodyless stream (RFC-048)', () => {
  it('cancels a stream instead of sending it at a bodyless status', async () => {
    const ctx = makeContext();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('chunk'));
      },
      cancel() {
        cancelled = true;
      },
    });

    ctx.send(stream, { status: 204 });

    const res = ctx.getResponse();
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    expect(cancelled).toBe(true);
  });

  it('cancels sendStream() body on HEAD or 204 so detached producers never leak', async () => {
    const ctx = makeContext({ url: 'http://localhost/sse', method: 'HEAD' });
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: 1\n\n'));
      },
      cancel() {
        cancelled = true;
      },
    });

    await ctx.sendStream(stream);
    const res = ctx.getResponse();
    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
    expect(cancelled).toBe(true);
  });
});

describe('WebContextBase — lazy header access', () => {
  it('reads no incoming header', () => {
    const counting = countingRequest();
    new TestContext(counting.request);

    expect(counting.headerReads()).toBe(0);
    expect(counting.headerOperations()).toBe(0);
  });

  it('a single-name lookup reads the platform headers directly', () => {
    const counting = countingRequest();
    const ctx = new TestContext(counting.request);

    expect(ctx.get('X-A')).toBe('1');
    expect(counting.headerReads()).toBe(1);
    expect(counting.headerOperations()).toBe(1);
  });
});

describe('WebContextBase — static known target fast path', () => {
  it('uses known method and path directly when URL has no query or fragment', () => {
    const req = { method: 'GET', url: 'http://127.0.0.1:8080/', headers: new Headers() } as unknown as Request;
    const ctx = new TestContext(req, '', undefined, 'GET', '/');
    expect(ctx.method).toBe('GET');
    expect(ctx.path).toBe('/');
    expect(ctx.query).toEqual({});
  });

  it('falls back to parseTargetInto when URL contains a query string or fragment', () => {
    const qCtx = new TestContext(new Request('http://127.0.0.1:8080/?a=1&b=2'), '', undefined, 'GET', '/');
    expect(qCtx.path).toBe('/');
    expect(qCtx.query).toEqual({ a: '1', b: '2' });

    const fCtx = new TestContext(rawTargetRequest('/#section'), '', undefined, 'GET', '/');
    expect(fCtx.path).toBe('/');
    expect(fCtx.url).toBe('/');
  });
});
