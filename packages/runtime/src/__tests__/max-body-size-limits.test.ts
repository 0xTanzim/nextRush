import { describe, expect, it } from 'vitest';
import { BodyTooLargeError, DEFAULT_BODY_LIMIT } from '../body-transport';
import { WebBodySource } from '../web-body-transport';
import { UniversalWebContext } from '../universal-context';

function jsonRequest(payload: string, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/upload', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: payload,
  });
}

function chunkedRequest(chunks: string[]): Request {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  return new Request('http://localhost/upload', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: stream,
    // @ts-expect-error streaming request bodies require duplex on Node's fetch
    duplex: 'half',
  });
}

function context(request: Request, maxBodySize?: number): UniversalWebContext {
  return new UniversalWebContext(request, undefined, undefined, { maxBodySize });
}

describe('configured maxBodySize bounds every Web context body read', () => {
  it('rejects a declared body above a low maxBodySize', async () => {
    const ctx = context(jsonRequest('x'.repeat(4096), { 'content-length': '4096' }), 64);

    await expect(ctx.bodySource.buffer()).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('rejects an undeclared chunked body above a low maxBodySize', async () => {
    const ctx = context(chunkedRequest(['a'.repeat(64), 'b'.repeat(64)]), 100);

    await expect(ctx.bodySource.text()).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('accepts a body within a raised maxBodySize', async () => {
    const payload = 'c'.repeat(2048);
    const ctx = context(jsonRequest(payload, { 'content-length': String(payload.length) }), 4096);

    await expect(ctx.bodySource.text()).resolves.toBe(payload);
  });

  it('keeps the default 1 MiB cap when maxBodySize is omitted', async () => {
    const ctx = context(jsonRequest('d'.repeat(DEFAULT_BODY_LIMIT + 1)));

    await expect(ctx.bodySource.buffer()).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('rejects the streaming read once the configured cap is crossed', async () => {
    const ctx = context(chunkedRequest(['e'.repeat(50), 'f'.repeat(50)]), 60);
    const stream = ctx.bodySource.stream() as ReadableStream<Uint8Array>;
    const reader = stream.getReader();

    await expect(
      (async () => {
        for (;;) {
          const { done } = await reader.read();
          if (done) return;
        }
      })()
    ).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('clamps buffer(limit) to configured maxBodySize so a higher caller limit cannot bypass on chunked bodies', async () => {
    const ctx = context(chunkedRequest(['m'.repeat(64), 'n'.repeat(64)]), 64);

    await expect(ctx.bodySource.buffer(DEFAULT_BODY_LIMIT)).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('still allows buffer(limit) to tighten below configured maxBodySize', async () => {
    const ctx = context(chunkedRequest(['p'.repeat(64), 'q'.repeat(64)]), 4096);

    await expect(ctx.bodySource.buffer(64)).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('rejects bodySource.json() with BodyTooLargeError instead of resolving undefined when Content-Length exceeds maxBodySize', async () => {
    const payload = JSON.stringify({ data: 'z'.repeat(256) });
    const ctx = context(
      jsonRequest(payload, { 'content-length': String(payload.length) }),
      64
    );

    await expect(ctx.bodySource.json()).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('declines readTextMappedWithin and readTextIfProvenWithin when Content-Length exceeds configured maxBodySize despite a higher caller limit', async () => {
    const payload = JSON.stringify({ data: 'r'.repeat(4096) });
    const ctxA = context(jsonRequest(payload, { 'content-length': String(payload.length) }), 64);
    const srcA = ctxA.bodySource as unknown as {
      readTextMappedWithin<T>(limit: number, transform: (s: string) => T): Promise<T | undefined>;
    };
    await expect(srcA.readTextMappedWithin(DEFAULT_BODY_LIMIT, (s) => s)).resolves.toBeUndefined();

    const ctxB = context(jsonRequest(payload, { 'content-length': String(payload.length) }), 64);
    const srcB = ctxB.bodySource as unknown as {
      readTextIfProvenWithin(limit: number): Promise<string | undefined>;
    };
    await expect(srcB.readTextIfProvenWithin(DEFAULT_BODY_LIMIT)).resolves.toBeUndefined();
  });
});

describe('maxBodySize is a ceiling for body-parser fast reads', () => {
  it('clamps a parser request above the app ceiling', async () => {
    const ctx = context(jsonRequest('g'.repeat(2048), { 'content-length': '2048' }), 64);

    await expect(
      ctx._readTextFastWithin(DEFAULT_BODY_LIMIT, (text) => text, (err) => {
        throw err;
      })
    ).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('still honours a parser limit stricter than the app ceiling', async () => {
    const ctx = context(jsonRequest('h'.repeat(2048), { 'content-length': '2048' }), 4096);

    await expect(
      ctx._readTextFastWithin(64, (text) => text, (err) => {
        throw err;
      })
    ).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('reads a body inside both limits through the fast path', async () => {
    const payload = '{"ok":true}';
    const ctx = context(jsonRequest(payload, { 'content-length': String(payload.length) }), 4096);

    await expect(
      ctx._readTextFastWithin(DEFAULT_BODY_LIMIT, (text) => text, (err) => {
        throw err;
      })
    ).resolves.toBe(payload);
  });

  it('bounds the fast path at 1 MiB when no maxBodySize is configured', async () => {
    const ctx = context(jsonRequest('i'.repeat(2048), { 'content-length': '2048' }));

    await expect(
      ctx._readTextFastWithin(8 * 1024 * 1024, (text) => text, (err) => {
        throw err;
      })
    ).resolves.toHaveLength(2048);
  });

  it('rejects invalid maxBodySize values in createUniversalFetchHandler()', async () => {
    const { createUniversalFetchHandler } = await import('../universal-runner');
    const app = {
      isReady: true,
      ready: async () => {},
      callback: () => async () => {},
      logger: { error: () => {}, warn: () => {}, info: () => {}, debug: () => {} },
      start: () => {},
      isProduction: false,
    };
    for (const bad of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY, 1.5]) {
      expect(() => createUniversalFetchHandler(app, { maxBodySize: bad })).toThrow(
        expect.objectContaining({ code: 'INVALID_MAX_BODY_SIZE' })
      );
    }
  });

  it('enforces hardLimit on WebBodySource.stream() when hardLimit is stricter than limit', async () => {
    const req = jsonRequest('s'.repeat(64));
    const src = new WebBodySource(req, { limit: 1024, hardLimit: 32 });
    const stream = src.stream() as ReadableStream<Uint8Array>;
    const reader = stream.getReader();
    await expect(
      (async () => {
        for (;;) {
          const { done } = await reader.read();
          if (done) break;
        }
      })()
    ).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('cancels an unframed streamed request once maxBodySize is crossed and rejects understated Content-Length bodies', async () => {
    const makeStreamedRequest = (headers: Record<string, string>) => {
      let pulls = 0;
      const chunk = new TextEncoder().encode('z'.repeat(40));
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          if (pulls <= 10) {
            controller.enqueue(chunk);
          } else {
            controller.close();
          }
        },
      });
      const req = new Request('http://localhost/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body,
        duplex: 'half',
      } as RequestInit & { duplex: 'half' });
      return { req, getPulls: () => pulls };
    };

    const chunked = makeStreamedRequest({});
    const srcChunked = new WebBodySource(chunked.req, { limit: 64, hardLimit: 64 });
    await expect(srcChunked.buffer(DEFAULT_BODY_LIMIT)).rejects.toBeInstanceOf(BodyTooLargeError);
    expect(chunked.getPulls()).toBeLessThanOrEqual(3);

    const fast = makeStreamedRequest({ 'content-length': '1' });
    const ctx = context(fast.req, 64);
    await expect(
      ctx._readTextFastWithin(DEFAULT_BODY_LIMIT, (text) => text, (err) => {
        throw err;
      })
    ).rejects.toBeInstanceOf(BodyTooLargeError);

    const mapped = makeStreamedRequest({ 'content-length': '1' });
    const srcMapped = new WebBodySource(mapped.req, { limit: 64, hardLimit: 64 });
    await expect(
      srcMapped.readTextMappedWithin(DEFAULT_BODY_LIMIT, (t) => t)
    ).rejects.toBeInstanceOf(BodyTooLargeError);

    const buffered = makeStreamedRequest({ 'content-length': '1' });
    const srcBuf = new WebBodySource(buffered.req, { limit: 64, hardLimit: 64 });
    await expect(srcBuf.buffer(DEFAULT_BODY_LIMIT)).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('aborts spoofed Content-Length: 10 streaming 100 KB on _readTextFastWithin without draining', async () => {
    let pulls = 0;
    let cancelled = false;
    const chunkSize = 1024;
    const limit = 2048;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulls >= 100) {
          controller.close();
          return;
        }
        pulls += 1;
        controller.enqueue(new Uint8Array(chunkSize).fill(0x78));
      },
      cancel() {
        cancelled = true;
      },
    });
    const req = new Request('http://localhost/items', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': '10',
      },
      body,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });

    const ctx = context(req, limit);
    await expect(
      ctx._readTextFastWithin(DEFAULT_BODY_LIMIT, (text) => text, (err) => {
        throw err;
      })
    ).rejects.toMatchObject({
      name: 'BodyTooLargeError',
      code: 'BODY_TOO_LARGE',
      status: 413,
      limit,
      received: chunkSize * 3,
    });
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThanOrEqual(4);
  });
});
