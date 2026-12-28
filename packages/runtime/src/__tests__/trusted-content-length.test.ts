import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BodyConsumedError, BodyTooLargeError, WebBodySource } from '../body-source.js';
import { WebContextBase } from '../web-context-base.js';

const NO_STREAMS = (): never => {
  throw new Error('streams unused');
};

class TestWebContext extends WebContextBase {
  constructor(request: Request, maxBodySize?: number, trustedContentLength?: boolean) {
    super(request, '', 'bun', NO_STREAMS, undefined, maxBodySize, undefined, undefined, trustedContentLength);
  }
}

function makeSpoofedStreamRequest(claimedLength: string, totalBytes: number, onPull?: () => void) {
  let pulls = 0;
  let cancelled = false;
  const chunk = new Uint8Array(16 * 1024).fill(0x61);
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      onPull?.();
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      controller.enqueue(chunk);
      sent += chunk.byteLength;
    },
    cancel() {
      cancelled = true;
    },
  });
  const req = new Request('http://localhost/upload', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'content-length': claimedLength,
    },
    body,
    duplex: 'half',
  } as RequestInit);
  return { req, getPulls: () => pulls, wasCancelled: () => cancelled };
}

function makeThrowingBodyGetterRequest(payload: string, contentLength = String(Buffer.byteLength(payload))) {
  const req = new Request('http://localhost/users', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'content-length': contentLength,
    },
    body: payload,
  });
  let bodyAccessed = false;
  Object.defineProperty(req, 'body', {
    configurable: true,
    get() {
      bodyAccessed = true;
      throw new Error('request.body must not be accessed when Content-Length is transport-trusted');
    },
  });
  return { req, wasBodyAccessed: () => bodyAccessed };
}

describe('trusted Content-Length fast text read contract', () => {
  it('stays on bounded streaming read when trustedContentLength is omitted or false', async () => {
    for (const trusted of [undefined, false] as const) {
      const { req, getPulls, wasCancelled } = makeSpoofedStreamRequest('10', 256 * 1024);
      const ctx = new TestWebContext(req, undefined, trusted);
      const pending = ctx._readTextFastWithin(
        1024,
        (text) => text,
        (err) => {
          throw err;
        }
      );
      expect(pending).toBeDefined();
      await expect(pending).rejects.toBeInstanceOf(BodyTooLargeError);
      expect(wasCancelled()).toBe(true);
      expect(getPulls()).toBeLessThanOrEqual(2);
    }
  });

  it('reads via request.text() without touching request.body when trustedContentLength is true and within limit', async () => {
    const payload = JSON.stringify({ name: 'John Doe', email: 'john@example.com' });
    const { req, wasBodyAccessed } = makeThrowingBodyGetterRequest(payload);
    const ctx = new TestWebContext(req, undefined, true);

    const result = await ctx._readTextFastWithin(
      1024,
      (text) => JSON.parse(text) as { name: string },
      (err) => {
        throw err;
      }
    );

    expect(result).toEqual({ name: 'John Doe', email: 'john@example.com' });
    expect(wasBodyAccessed()).toBe(false);
  });

  it('propagates pre-middleware trusted Content-Length into WebBodySource without touching request.body', async () => {
    const payload = JSON.stringify({ ok: true });
    const { req, wasBodyAccessed } = makeThrowingBodyGetterRequest(payload);
    const ctx = new TestWebContext(req, undefined, true);

    const text = await ctx.bodySource.text();
    expect(text).toBe(payload);
    expect(wasBodyAccessed()).toBe(false);
  });

  it('locks Content-Length at context creation so post-creation header mutation cannot lower it', async () => {
    const payload = 'a'.repeat(100);
    const req = new Request('http://localhost/users', {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'content-length': '100',
      },
      body: payload,
    });
    const ctx = new TestWebContext(req, undefined, true);

    req.headers.set('content-length', '5');

    expect(ctx.bodyLength).toBe(100);
    const pending = ctx._readTextFastWithin(
      50,
      (text) => text,
      (err) => {
        throw err;
      }
    );
    await expect(pending).rejects.toBeInstanceOf(BodyTooLargeError);

    const ctx2 = new TestWebContext(
      new Request('http://localhost/users', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'content-length': '100' },
        body: payload,
      }),
      undefined,
      true
    );
    (ctx2 as unknown as { _req: Request })._req.headers.set('content-length', '5');
    await expect(ctx2.bodySource.buffer(50)).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('keeps chunked/missing-CL requests on bounded streaming read even if headers are mutated later', async () => {
    let pulled = 0;
    const chunk = new Uint8Array(16 * 1024).fill(0x62);
    let sent = 0;
    let cancelled = false;
    const req = new Request('http://localhost/chunked', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1;
          if (sent >= 256 * 1024) {
            controller.close();
            return;
          }
          controller.enqueue(chunk);
          sent += chunk.byteLength;
        },
        cancel() {
          cancelled = true;
        },
      }),
      duplex: 'half',
    } as RequestInit);

    const ctx = new TestWebContext(req, undefined, true);
    req.headers.set('content-length', '5');

    expect(ctx.bodyLength).toBeUndefined();
    const pending = ctx._readTextFastWithin(
      1024,
      (text) => text,
      (err) => {
        throw err;
      }
    );
    expect(pending).toBeUndefined();
    await expect(ctx.bodySource.buffer(1024)).rejects.toBeInstanceOf(BodyTooLargeError);
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThanOrEqual(2);
  });

  it('rejects multi-byte UTF-8 payloads exceeding limit when trustedContentLength is false', async () => {
    const emojiBody = '🚀'.repeat(40);
    const req = new Request('http://localhost/utf8', {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'content-length': '10',
      },
      body: emojiBody,
    });
    const ctx = new TestWebContext(req, undefined, false);

    const pending = ctx._readTextFastWithin(
      100,
      (text) => text,
      (err) => {
        throw err;
      }
    );
    await expect(pending).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('never trusts malformed or non-canonical Content-Length headers', async () => {
    await fc.assert(
      fc.property(
        fc.oneof(
          fc.constant(''),
          fc.constant(' 5'),
          fc.constant('5 '),
          fc.constant('+5'),
          fc.constant('-5'),
          fc.constant('0x5'),
          fc.constant('5, 5'),
          fc.constant('5, 10'),
          fc.constant('9'.repeat(30)),
          fc.string().filter((s) => !/^\d+$/.test(s))
        ),
        (rawCl) => {
          const headers = new Headers({ 'content-type': 'application/json' });
          try {
            headers.set('content-length', rawCl);
          } catch {
            return;
          }
          const normalized = headers.get('content-length');
          if (normalized !== null && /^\d+$/.test(normalized)) {
            return;
          }
          const req = new Request('http://localhost/fuzz', {
            method: 'POST',
            headers,
            body: '{}',
          });
          const ctx = new TestWebContext(req, undefined, true);
          expect(ctx.bodyLength).toBeUndefined();
        }
      ),
      { seed: 424242, numRuns: 100 }
    );
  });

  it('does not return corrupted UTF-8 replacement bytes when buffer() is called after lossy native text()', async () => {
    const raw = new Uint8Array([0xff, 0xfe, 0x41, 0x80, 0x62]);
    const req = new Request('http://localhost/bin', {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'content-length': String(raw.byteLength),
      },
      body: raw,
    });
    const src = new WebBodySource(req, { limit: 1024 }, raw.byteLength);
    await src.text();
    await expect(src.buffer()).rejects.toBeInstanceOf(BodyConsumedError);
  });

  it('reads raw bytes without touching request.body and preserves invalid UTF-8 when trustedContentLength is set', async () => {
    const raw = new Uint8Array([0xff, 0xfe, 0x41, 0x80, 0x62]);
    const req = new Request('http://localhost/raw', {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(raw.byteLength),
      },
      body: raw,
    });
    let bodyAccessed = false;
    Object.defineProperty(req, 'body', {
      configurable: true,
      get() {
        bodyAccessed = true;
        throw new Error('request.body must not be accessed for trusted buffer()');
      },
    });
    const src = new WebBodySource(req, { limit: 1024 }, raw.byteLength);
    const out = await src.buffer();
    expect(Array.from(out)).toEqual([0xff, 0xfe, 0x41, 0x80, 0x62]);
    expect(bodyAccessed).toBe(false);
  });

  it('uses locked wire byte length instead of falsely 413-ing expanded U+FFFD text under RES_TRUSTED_CL', async () => {
    const raw = new Uint8Array(60).fill(0xff);
    const req = new Request('http://localhost/utf8-wire', {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'content-length': String(raw.byteLength),
      },
      body: raw,
    });
    const ctx = new TestWebContext(req, undefined, true);
    const text = await ctx._readTextFastWithin(
      64,
      (t) => t,
      (err) => {
        throw err;
      }
    );
    expect(text).toBeDefined();
    expect(text!.length).toBe(60);
  });

  it('WebBodySource keeps bounded streaming read when trustedContentLength is undefined', async () => {
    const { req, wasCancelled } = makeSpoofedStreamRequest('10', 256 * 1024);
    const src = new WebBodySource(req, { limit: 1024 });
    await expect(src.json()).rejects.toBeInstanceOf(BodyTooLargeError);
    expect(wasCancelled()).toBe(true);
  });
});
