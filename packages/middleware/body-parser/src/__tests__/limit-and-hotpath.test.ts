import { describe, expect, it, vi } from 'vitest';
import { json } from '../parsers/json.js';
import { bodyParser } from '../parsers/combined.js';
import { readBodyText } from '../parsers/reader.js';
import { DEFAULT_LIMITS } from '../constants.js';
import type { BodyParserBodySource } from '../types.js';
import type { BodySource, Context } from '@nextrush/types';

type TestContext = Context & { rawBody?: Buffer | Uint8Array };

interface MakeCtxOptions {
  method?: string;
  body?: string;
  contentType?: string;
  contentLength?: number;
}

function makeCtx(opts: MakeCtxOptions = {}): {
  ctx: TestContext;
  calls: { bufferLimit: number | undefined };
} {
  const { method = 'POST', body = '', contentType = 'application/json', contentLength } = opts;
  const bytes = new TextEncoder().encode(body);
  const calls: { bufferLimit: number | undefined } = { bufferLimit: undefined };

  const headers: Record<string, string> = { 'content-type': contentType };
  if (contentLength !== undefined) headers['content-length'] = String(contentLength);

  const ctx = {
    method,
    path: '/',
    headers,
    bodySource: {
      text: async () => body,
      buffer: async (limit?: number) => {
        calls.bufferLimit = limit;
        if (limit !== undefined && bytes.byteLength > limit) {
          const err = new Error(`Body too large: ${bytes.byteLength} > ${limit}`);
          err.name = 'BodyTooLargeError';
          throw err;
        }
        return bytes;
      },
      json: async () => JSON.parse(body),
      get consumed() {
        return false;
      },
      get contentLength() {
        return contentLength;
      },
      get contentType() {
        return contentType;
      },
    },
  } as unknown as TestContext;
  return { ctx, calls };
}

describe('BP-A — configured limit reaches the reader', () => {
  it('honors a configured limit larger than the adapter 1MB default', async () => {
    const big = 'a'.repeat(2 * 1024 * 1024);
    const { ctx, calls } = makeCtx({ body: JSON.stringify({ x: big }) });
    const next = vi.fn().mockResolvedValue(undefined);

    await json({ limit: '5mb' })(ctx, next);

    expect(calls.bufferLimit).toBe(5 * 1024 * 1024);
    expect((ctx.body as { x: string }).x).toBe(big);
    expect(next).toHaveBeenCalledTimes(1);

    const { ctx: defaultCtx, calls: defaultCalls } = makeCtx({ body: '{"a":1}' });
    await json()(defaultCtx, vi.fn().mockResolvedValue(undefined));
    expect(defaultCalls.bufferLimit).toBe(DEFAULT_LIMITS.JSON);
  });

  it('rejects over a small configured limit and reports THAT limit', async () => {
    const body = JSON.stringify({ x: 'a'.repeat(900 * 1024) });
    const { ctx, calls } = makeCtx({ body });
    const next = vi.fn();

    await expect(json({ limit: '10kb' })(ctx, next)).rejects.toMatchObject({
      code: 'ENTITY_TOO_LARGE',
    });
    expect(calls.bufferLimit).toBe(10 * 1024);
    expect(next).not.toHaveBeenCalled();

    const { ctx: ctx2 } = makeCtx({ body });
    await Promise.resolve(json({ limit: '10kb' })(ctx2, vi.fn())).catch((e: unknown) => {
      expect((e as Error).message).toContain(String(10 * 1024));
    });
  });
});

describe('BP-D — depth-walk byte-floor gate', () => {
  it('rejects depth beyond maxDepth at the byte-floor boundary', async () => {
    const { ctx } = makeCtx({ body: '[[[]]]' });
    await expect(json({ maxDepth: 2 })(ctx, vi.fn())).rejects.toMatchObject({
      code: 'JSON_DEPTH_EXCEEDED',
    });
  });

  it('accepts a payload below the byte floor (walk skipped), result unchanged', async () => {
    const { ctx } = makeCtx({ body: '[[]]' });
    const next = vi.fn().mockResolvedValue(undefined);
    await json({ maxDepth: 2 })(ctx, next);
    expect(ctx.body).toEqual([[]]);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('never rejects when maxDepth is Infinity', async () => {
    const depth = 500;
    const body = '['.repeat(depth) + ']'.repeat(depth);
    const { ctx } = makeCtx({ body });
    const next = vi.fn().mockResolvedValue(undefined);
    await json({ maxDepth: Infinity })(ctx, next);
    expect(Array.isArray(ctx.body)).toBe(true);
  });
});

describe('BP-H — method policy (DELETE parseable, TRACE bodyless)', () => {
  it('parses a DELETE request body', async () => {
    const { ctx } = makeCtx({ method: 'DELETE', body: '{"gone":true}' });
    const next = vi.fn().mockResolvedValue(undefined);
    await json()(ctx, next);
    expect(ctx.body).toEqual({ gone: true });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('treats TRACE as bodyless (skips parsing)', async () => {
    const { ctx } = makeCtx({ method: 'TRACE', body: '{"x":1}' });
    const next = vi.fn().mockResolvedValue(undefined);
    await json()(ctx, next);
    expect(ctx.body).toBeUndefined();
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe('BP-E — combined parser routes once, output matches individual parsers', () => {
  it('bodyParser() JSON result equals json() directly', async () => {
    const body = '{"a":1,"b":[2,3]}';
    const { ctx: c1 } = makeCtx({ body });
    const { ctx: c2 } = makeCtx({ body });
    await bodyParser()(c1, vi.fn().mockResolvedValue(undefined));
    await json()(c2, vi.fn().mockResolvedValue(undefined));
    expect(c1.body).toEqual(c2.body);
    expect(c1.body).toEqual({ a: 1, b: [2, 3] });
  });

});

describe('BP-K — text path integration (parity with the byte path)', () => {
  interface TextCtxOptions {
    body: string;
    contentLength?: number;
    provenText?: string;
    textThrows?: unknown;
  }

  function makeTextCtx(opts: TextCtxOptions): {
    ctx: TestContext;
    calls: { bufferLimit: number | undefined; textLimit: number | undefined };
  } {
    const bytes = new TextEncoder().encode(opts.body);
    const calls: { bufferLimit: number | undefined; textLimit: number | undefined } = {
      bufferLimit: undefined,
      textLimit: undefined,
    };
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (opts.contentLength !== undefined) headers['content-length'] = String(opts.contentLength);

    const bodySource: BodyParserBodySource & {
      readTextIfProvenWithin(limit: number): Promise<string | undefined>;
    } = {
      text: async () => opts.body,
      buffer: async (limit?: number) => {
        calls.bufferLimit = limit;
        if (limit !== undefined && bytes.byteLength > limit) {
          const err = new Error(`Body too large: ${bytes.byteLength} > ${limit}`);
          err.name = 'BodyTooLargeError';
          throw err;
        }
        return bytes;
      },
      readTextIfProvenWithin: async (limit: number) => {
        calls.textLimit = limit;
        if (opts.textThrows !== undefined) throw opts.textThrows;
        return opts.provenText;
      },
      json: async () => JSON.parse(opts.body),
      get consumed() {
        return false;
      },
      get contentLength() {
        return opts.contentLength;
      },
      get contentType() {
        return 'application/json';
      },
    };
    const ctx = {
      method: 'POST',
      path: '/',
      headers,
      bodySource,
    } as unknown as TestContext;
    return { ctx, calls };
  }

  it('1 KB JSON parses identically on the text path and the byte path', async () => {
    const body = JSON.stringify({ items: Array.from({ length: 100 }, (_, i) => ({ i, s: 'x'.repeat(4) })) });
    expect(body.length).toBeGreaterThan(1024);

    const { ctx: textCtx, calls } = makeTextCtx({
      body,
      contentLength: body.length,
      provenText: body,
    });
    const { ctx: byteCtx } = makeCtx({ body, contentLength: body.length });

    await json()(textCtx, vi.fn().mockResolvedValue(undefined));
    await json()(byteCtx, vi.fn().mockResolvedValue(undefined));

    expect(textCtx.body).toEqual(byteCtx.body);
    expect(calls.textLimit).toBe(DEFAULT_LIMITS.JSON);
    expect(calls.bufferLimit).toBeUndefined();
  });

  it('rawBody bytes are identical whether or not the source can prove the body fits', async () => {
    const body = '{"name":"zoë","note":"café"}';
    const expected = new TextEncoder().encode(body);

    const { ctx: textCtx, calls } = makeTextCtx({
      body,
      contentLength: expected.byteLength,
      provenText: body,
    });
    const { ctx: byteCtx } = makeCtx({ body, contentLength: expected.byteLength });

    await json({ rawBody: true })(textCtx, vi.fn().mockResolvedValue(undefined));
    await json({ rawBody: true })(byteCtx, vi.fn().mockResolvedValue(undefined));

    expect(Array.from(textCtx.rawBody as Uint8Array)).toEqual(Array.from(expected));
    expect(Array.from(textCtx.rawBody as Uint8Array)).toEqual(
      Array.from(byteCtx.rawBody as Uint8Array)
    );
    expect(calls.textLimit).toBeUndefined();
    expect(calls.bufferLimit).toBe(DEFAULT_LIMITS.JSON);
  });

  it('a chunked 900 KB body still fails a 10 KB limit through the incremental reader', async () => {
    const body = JSON.stringify({ x: 'a'.repeat(900 * 1024) });
    const { ctx, calls } = makeTextCtx({ body, provenText: undefined });
    const next = vi.fn();

    await expect(json({ limit: '10kb' })(ctx, next)).rejects.toMatchObject({
      code: 'ENTITY_TOO_LARGE',
    });

    expect(calls.textLimit).toBe(10 * 1024);
    expect(calls.bufferLimit).toBe(10 * 1024);
    expect(next).not.toHaveBeenCalled();
  });

  it('maps a consumed body from the text read to BODY_READ_ERROR', async () => {
    const consumed = Object.assign(new Error('already read'), { name: 'BodyConsumedError' });
    const { ctx } = makeTextCtx({ body: '{}', textThrows: consumed });

    await expect(readBodyText(ctx, DEFAULT_LIMITS.JSON)).rejects.toMatchObject({
      code: 'BODY_READ_ERROR',
      cause: 'Body has already been consumed',
    });

    const { ctx: genericCtx } = makeTextCtx({ body: '{}', textThrows: new Error('stream closed') });
    await expect(readBodyText(genericCtx, DEFAULT_LIMITS.JSON)).rejects.toMatchObject({
      code: 'BODY_READ_ERROR',
      cause: 'stream closed',
    });

    const { ctx: nonErrorCtx } = makeTextCtx({ body: '{}', textThrows: 'not an error' });
    await expect(readBodyText(nonErrorCtx, DEFAULT_LIMITS.JSON)).rejects.toMatchObject({
      code: 'BODY_READ_ERROR',
      cause: 'Unknown error reading body',
    });
  });
});

describe('BP-J — BodyParserBodySource stays compatible with the canonical BodySource', () => {
  it('the canonical BodySource remains assignable to the decoupled interface', () => {
    type _Assert = BodySource extends BodyParserBodySource ? true : false;
    const ok: _Assert = true;
    expect(ok).toBe(true);
  });
});
