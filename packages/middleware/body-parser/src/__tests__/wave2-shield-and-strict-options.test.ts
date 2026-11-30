import { describe, expect, it, vi } from 'vitest';
import { SKIP_ON_BODYLESS } from '../constants.js';
import { bodyParser } from '../parsers/combined.js';
import { json } from '../parsers/json.js';
import { raw } from '../parsers/raw.js';
import { text } from '../parsers/text.js';
import { urlencoded } from '../parsers/urlencoded.js';
import type { BodyParserContext } from '../types.js';

function makeWebCtx(body: string, contentType = 'application/json', method = 'POST'): BodyParserContext {
  const bytes = new TextEncoder().encode(body);
  let consumed = false;
  const source = {
    consumed: false,
    contentLength: bytes.byteLength,
    contentType,
    text: async () => body,
    buffer: async (limit?: number) => {
      if (consumed) throw Object.assign(new Error('consumed'), { name: 'BodyConsumedError' });
      consumed = true;
      if (limit !== undefined && bytes.byteLength > limit) {
        throw Object.assign(new Error('too large'), { name: 'BodyTooLargeError' });
      }
      return bytes;
    },
    json: async () => JSON.parse(body),
    readTextMappedWithin: vi.fn(
      async <T = string>(
        limit: number,
        transform?: (text: string) => T | PromiseLike<T>,
        onReadError?: (err: unknown) => never,
        onDeclined?: () => Promise<T>
      ) => {
        if (consumed) {
          const err = Object.assign(new Error('consumed'), { name: 'BodyConsumedError' });
          if (onReadError) onReadError(err);
          throw err;
        }
        if (bytes.byteLength > limit) {
          return onDeclined ? onDeclined() : undefined;
        }
        consumed = true;
        return transform ? transform(body) : (body as unknown as T);
      }
    ),
  };
  return {
    method,
    path: '/test',
    headers: {
      'content-type': contentType,
      'content-length': String(bytes.byteLength),
    },
    bodySource: source as unknown as NonNullable<BodyParserContext['bodySource']>,
  };
}

describe('Wave 2: Two-stage pre-parse JSON depth shield', () => {
  it('blocks depth-30k DoS before JSON.parse() runs', async () => {
    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      const payload = '['.repeat(30_000) + ']'.repeat(30_000);
      const ctx = makeWebCtx(payload);
      await expect(json()(ctx, vi.fn())).rejects.toMatchObject({
        code: 'JSON_DEPTH_EXCEEDED',
      });
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      parseSpy.mockRestore();
    }
  });

  it('handles escaped quotes and even/odd backslashes inside string literals accurately', async () => {
    // Nested 2 levels, but string contains 70 '[' with escaped quotes and backslashes
    const trick = JSON.stringify({
      ok: {
        s: String.raw`\"[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[\\`,
        t: 'a\\"',
        arr: [1, 2],
      },
    });
    const ctx = makeWebCtx(trick);
    const next = vi.fn().mockResolvedValue(undefined);
    await json({ maxDepth: 3 })(ctx, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect((ctx.body as { ok: { arr: number[] } }).ok.arr).toEqual([1, 2]);
  });

  it('accepts wide 10k flat object arrays and 400k bracket strings within maxDepth', async () => {
    const wide = JSON.stringify(Array.from({ length: 10_000 }, (_, i) => ({ i })));
    const ctxWide = makeWebCtx(wide, 'application/json');
    await json({ limit: '5mb', maxDepth: 4 })(ctxWide, vi.fn().mockResolvedValue(undefined));
    expect(Array.isArray(ctxWide.body)).toBe(true);
    expect((ctxWide.body as unknown[]).length).toBe(10_000);

    const bigStr = JSON.stringify({ payload: '['.repeat(400_000) });
    const ctxStr = makeWebCtx(bigStr);
    await json({ limit: '5mb', maxDepth: 2 })(ctxStr, vi.fn().mockResolvedValue(undefined));
    expect((ctxStr.body as { payload: string }).payload.length).toBe(400_000);
  });

  it('defers unterminated strings and malformed syntax below maxDepth to INVALID_JSON', async () => {
    const unterminated = '{"k":"' + '['.repeat(200);
    const ctx = makeWebCtx(unterminated);
    await expect(json()(ctx, vi.fn())).rejects.toMatchObject({
      code: 'INVALID_JSON',
    });
  });

  it('still enforces maxDepth post-parse when custom reviver expands structure', async () => {
    const flat = '{"a":"' + 'x'.repeat(20) + '"}';
    const ctx = makeWebCtx(flat);
    await expect(
      json({
        maxDepth: 1,
        reviver: (_k, v) => (typeof v === 'string' ? { deep: { deeper: v } } : v),
      })(ctx, vi.fn())
    ).rejects.toMatchObject({
      code: 'JSON_DEPTH_EXCEEDED',
    });
  });
});

describe('Wave 2: AX/DX strict option validation & limit propagation', () => {
  it('propagates top-level bodyParser({ limit }) to all sub-parsers while letting explicit sub-limits override', async () => {
    const parser = bodyParser({ limit: '64b', text: {}, raw: {} });
    const bigJson = JSON.stringify({ pad: 'a'.repeat(100) });
    await expect(parser(makeWebCtx(bigJson, 'application/json'), vi.fn())).rejects.toMatchObject({
      code: 'ENTITY_TOO_LARGE',
    });

    const bigForm = 'k=' + 'b'.repeat(100);
    await expect(
      parser(makeWebCtx(bigForm, 'application/x-www-form-urlencoded'), vi.fn())
    ).rejects.toMatchObject({
      code: 'ENTITY_TOO_LARGE',
    });

    const bigText = 'c'.repeat(100);
    await expect(parser(makeWebCtx(bigText, 'text/plain'), vi.fn())).rejects.toMatchObject({
      code: 'ENTITY_TOO_LARGE',
    });

    const bigRaw = 'd'.repeat(100);
    await expect(
      parser(makeWebCtx(bigRaw, 'application/octet-stream'), vi.fn())
    ).rejects.toMatchObject({
      code: 'ENTITY_TOO_LARGE',
    });

    const overridden = bodyParser({ limit: '64b', json: { limit: '1kb' } });
    const ctxOk = makeWebCtx(bigJson, 'application/json');
    await overridden(ctxOk, vi.fn().mockResolvedValue(undefined));
    expect((ctxOk.body as { pad: string }).pad.length).toBe(100);
  });

  it('throws TypeError at construction for unknown options or invalid config values', () => {
    expect(() => bodyParser({ limt: '1mb' } as never)).toThrow(TypeError);
    expect(() => bodyParser({ onUnsupportedContentType: 'warn' } as never)).toThrow(TypeError);
    expect(() => bodyParser({ limit: '500bad' })).toThrow(TypeError);
    expect(() => json({ max_depth: 5 } as never)).toThrow(TypeError);
    expect(() => json({ maxDepth: -1 })).toThrow(TypeError);
    expect(() => json({ maxDepth: NaN })).toThrow(TypeError);
    expect(() => urlencoded({ unknownKey: true } as never)).toThrow(TypeError);
    expect(() => text({ charset: 'utf8' } as never)).toThrow(TypeError);
    expect(() => raw({ extra: 1 } as never)).toThrow(TypeError);
  });
});

describe('Wave 2: Fused single-hop reader, SKIP_ON_BODYLESS, and downstream error isolation', () => {
  it('tags bodyParser, json, urlencoded, text, and raw with SKIP_ON_BODYLESS', () => {
    for (const mw of [bodyParser(), json(), urlencoded(), text(), raw()]) {
      expect((mw as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS]).toBe(true);
    }
  });

  it('never wraps downstream next() errors inside BODY_READ_ERROR across WebBodySource', async () => {
    const authErr = Object.assign(new Error('Unauthorized'), { status: 401, code: 'UNAUTHORIZED' });
    const ctx = makeWebCtx('{"ok":true}');

    await expect(
      bodyParser()(ctx, async () => {
        throw authErr;
      })
    ).rejects.toBe(authErr);
  });

  it('uses readTextMappedWithin for single-hop JSON parsing and returns frozen bag for empty urlencoded', async () => {
    const ctxJson = makeWebCtx('{"x":42}');
    const mappedSpy = (ctxJson.bodySource as unknown as { readTextMappedWithin: ReturnType<typeof vi.fn> })
      .readTextMappedWithin;
    await bodyParser()(ctxJson, vi.fn().mockResolvedValue(undefined));
    expect(mappedSpy).toHaveBeenCalledTimes(1);
    expect(ctxJson.body).toEqual({ x: 42 });

    const ctxEmptyForm = makeWebCtx('', 'application/x-www-form-urlencoded');
    await bodyParser()(ctxEmptyForm, vi.fn().mockResolvedValue(undefined));
    expect(ctxEmptyForm.body).toEqual({});
    expect(Object.isFrozen(ctxEmptyForm.body)).toBe(true);
  });
});
