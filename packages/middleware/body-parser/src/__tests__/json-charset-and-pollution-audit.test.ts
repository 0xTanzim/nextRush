import { describe, expect, it, vi } from 'vitest';
import { json } from '../parsers/json';
import type { BodyParserContext } from '../types';

function createBodySource(body: string): BodyParserContext['bodySource'] {
  const buf = new TextEncoder().encode(body);
  let consumed = false;
  return {
    async text() {
      consumed = true;
      return body;
    },
    async buffer() {
      consumed = true;
      return buf;
    },
    async json<T>() {
      consumed = true;
      return JSON.parse(body) as T;
    },
    get consumed() {
      return consumed;
    },
    get contentLength() {
      return undefined;
    },
    get contentType() {
      return undefined;
    },
  };
}

function createMockContext(contentType: string, body: string): BodyParserContext {
  return {
    method: 'POST',
    path: '/',
    headers: {
      'content-type': contentType,
      'content-length': String(Buffer.byteLength(body)),
    },
    bodySource: createBodySource(body),
  };
}

describe('JSON body parser — charset handling', () => {
  it('a UTF-8 body is parsed correctly regardless of a mismatched declared charset', async () => {
    const next = vi.fn().mockResolvedValue(undefined);
    const ctx = createMockContext(
      'application/json; charset=iso-8859-1',
      JSON.stringify({ name: 'café' })
    );

    await json()(ctx, next);

    expect(ctx.body).toEqual({ name: 'café' });
    expect(next).toHaveBeenCalledOnce();
  });
});

describe('JSON body parser — prototype pollution', () => {
  it('a `__proto__` key in the JSON body becomes an own property, never a prototype-chain write', async () => {
    const next = vi.fn().mockResolvedValue(undefined);
    const ctx = createMockContext('application/json', '{"__proto__":{"polluted":true}}');

    await json()(ctx, next);

    const body = ctx.body as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(body, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('a nested `constructor.prototype` path in the JSON body does not pollute Object.prototype', async () => {
    const next = vi.fn().mockResolvedValue(undefined);
    const ctx = createMockContext(
      'application/json',
      '{"a":{"constructor":{"prototype":{"polluted":true}}}}'
    );

    await json()(ctx, next);

    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects unicode-escaped prototype pollution smuggling (\\u005f_proto\\u005f) with 400 while preserving literal __proto__', async () => {
    const smuggledPayloads = [
      '{"\\u005f_proto_\\u005f":{"polluted":true}}',
      '{"nested":[{"\\u0063onstructor":{"\\u0070rototype":{"polluted":true}}}]}',
    ];

    for (const payload of smuggledPayloads) {
      const next = vi.fn().mockResolvedValue(undefined);
      const ctx = createMockContext('application/json', payload);
      await expect(json()(ctx, next)).rejects.toMatchObject({ status: 400 });
      expect(next).not.toHaveBeenCalled();
    }

    const literalNext = vi.fn().mockResolvedValue(undefined);
    const literalCtx = createMockContext('application/json', '{"__proto__":{"safe":1}}');
    await json()(literalCtx, literalNext);
    expect(literalNext).toHaveBeenCalledOnce();
    expect(Object.prototype.hasOwnProperty.call(literalCtx.body as object, '__proto__')).toBe(true);
  });
});
