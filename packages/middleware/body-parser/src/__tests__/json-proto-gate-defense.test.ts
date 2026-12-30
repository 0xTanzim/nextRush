import type { Context } from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { json } from '../parsers/json.js';
import type { BodyParserContext } from '../types.js';

function createJsonCtx(payload: string): Context {
  const bytes = new TextEncoder().encode(payload);
  let consumed = false;
  return {
    method: 'POST',
    path: '/test',
    headers: {
      'content-type': 'application/json',
      'content-length': String(bytes.byteLength),
    },
    bodySource: {
      consumed: false,
      contentLength: bytes.byteLength,
      contentType: 'application/json',
      text: async () => payload,
      buffer: async (limit?: number) => {
        if (consumed) throw Object.assign(new Error('consumed'), { name: 'BodyConsumedError' });
        consumed = true;
        if (limit !== undefined && bytes.byteLength > limit) {
          throw Object.assign(new Error('too large'), { name: 'BodyTooLargeError' });
        }
        return bytes;
      },
      json: async () => JSON.parse(payload),
      readTextMappedWithin: async <T = string>(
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
          return onDeclined ? onDeclined() : (undefined as unknown as T);
        }
        consumed = true;
        return transform ? transform(payload) : (payload as unknown as T);
      },
    } as unknown as NonNullable<BodyParserContext['bodySource']>,
  } as unknown as Context;
}

describe('JSON prototype-key gate without backslashes', () => {
  it('rejects unescaped __proto__, constructor, and prototype object keys at any depth', async () => {
    const forbiddenKeys = ['__proto__', 'constructor', 'prototype'] as const;
    const beforeProto = JSON.stringify(Object.getOwnPropertyNames(Object.prototype));

    await fc.assert(
      fc.property(
        fc.constantFrom(...forbiddenKeys),
        fc.nat({ max: 4 }),
        fc.string({ maxLength: 12 }).filter((s) => !s.includes('\\')),
        async (key, depth, safeVal) => {
          let payload = `{"${key}":{"polluted":true}}`;
          for (let i = 0; i < depth; i++) {
            payload = i % 2 === 0 ? `{"nested":${payload}}` : `[${payload}]`;
          }
          if (depth === 0 && safeVal.length > 0) {
            payload = payload.replace('{', `{"safe":${JSON.stringify(safeVal).replace(/\\/g, '')},`);
          }
          const ctx = createJsonCtx(payload);
          const next = vi.fn().mockResolvedValue(undefined);
          await expect(json()(ctx, next)).rejects.toMatchObject({
            status: 400,
            code: 'INVALID_JSON',
          });
          expect(next).not.toHaveBeenCalled();
          expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        }
      ),
      { seed: 20261223, numRuns: 60 }
    );

    expect(JSON.stringify(Object.getOwnPropertyNames(Object.prototype))).toBe(beforeProto);
  });

  it('rejects unescaped forbidden keys on the rawBody/verify byte-buffer path too', async () => {
    for (const payload of [
      '{"__proto__":{"polluted":true}}',
      '{"constructor":{"prototype":{"polluted":true}}}',
      '{"prototype":{"polluted":true}}',
    ]) {
      const ctx = createJsonCtx(payload);
      const next = vi.fn().mockResolvedValue(undefined);
      await expect(json({ rawBody: true })(ctx, next)).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_JSON',
      });
      expect(next).not.toHaveBeenCalled();
    }
  });

  it('allows harmless string values mentioning __proto__, constructor, or prototype', async () => {
    const cases = [
      { message: '__proto__ is a string value here' },
      { note: 'constructor and prototype are ordinary words' },
      { items: ['__proto__', 'constructor', 'prototype'] },
    ];

    for (const body of cases) {
      const ctx = createJsonCtx(JSON.stringify(body));
      const next = vi.fn().mockResolvedValue(undefined);
      await json()(ctx, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(ctx.body).toEqual(body);
    }
  });

  it('continues to parse normal JSON without forbidden keys', async () => {
    const ctx = createJsonCtx('{"id":1,"name":"alice","tags":["a","b"]}');
    const next = vi.fn().mockResolvedValue(undefined);
    await json()(ctx, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.body).toEqual({ id: 1, name: 'alice', tags: ['a', 'b'] });
  });

  it('enforces maxDepth and iterative deep traversal on small <=1536B post-parse payloads including malformed bombs', async () => {
    const exactOk = `${'{"a":'.repeat(32)}1${'}'.repeat(32)}`;
    const ctxOk = createJsonCtx(exactOk);
    const nextOk = vi.fn().mockResolvedValue(undefined);
    await json({ maxDepth: 32 })(ctxOk, nextOk);
    expect(nextOk).toHaveBeenCalledTimes(1);

    const tooDeep = `${'{"a":'.repeat(33)}1${'}'.repeat(33)}`;
    await expect(json({ maxDepth: 32 })(createJsonCtx(tooDeep), vi.fn())).rejects.toMatchObject({
      status: 400,
      code: 'JSON_DEPTH_EXCEEDED',
    });

    const deep160 = `${'['.repeat(160)}1${']'.repeat(160)}`;
    const next160 = vi.fn().mockResolvedValue(undefined);
    await json({ maxDepth: Infinity })(createJsonCtx(deep160), next160);
    expect(next160).toHaveBeenCalledTimes(1);

    const malformedDeep = `${'['.repeat(40)}broken`;
    await expect(json({ maxDepth: 32 })(createJsonCtx(malformedDeep), vi.fn())).rejects.toMatchObject({
      status: 400,
      code: 'JSON_DEPTH_EXCEEDED',
    });

    await expect(json({ maxDepth: 0 })(createJsonCtx('{}'), vi.fn())).rejects.toMatchObject({
      status: 400,
      code: 'JSON_DEPTH_EXCEEDED',
    });
  });
});
