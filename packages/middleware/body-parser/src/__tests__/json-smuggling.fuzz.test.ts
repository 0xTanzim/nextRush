import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { BodyParserError } from '../errors';
import { json } from '../parsers/json';
import type { BodyParserContext } from '../types';

function mockJsonCtx(body: string): BodyParserContext {
  const bytes = new TextEncoder().encode(body);
  return {
    method: 'POST',
    path: '/',
    headers: {
      'content-type': 'application/json',
      'content-length': String(bytes.byteLength),
    },
    bodySource: {
      consumed: false,
      contentLength: bytes.byteLength,
      contentType: 'application/json',
      text: async () => body,
      buffer: async () => bytes,
      json: async <T>() => JSON.parse(body) as T,
    },
  };
}

describe('Wave 4 fuzz — JSON \\u005f prototype pollution smuggling', () => {
  it('rejects arbitrary unicode-escaped forbidden keys at any nesting without polluting Object.prototype', async () => {
    const beforeProto = JSON.stringify(Object.getOwnPropertyNames(Object.prototype));
    const escapedKeys = [
      '\\u005f_proto_\\u005f',
      '_\\u005fproto__',
      '\\u0063onstructor',
      'cons\\u0074ructor',
      '\\u0070rototype',
    ];

    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...escapedKeys),
        fc.nat({ max: 4 }),
        fc.string({ maxLength: 32 }),
        async (escapedKey, depth, safeVal) => {
          let payload = `{"${escapedKey}":{"polluted":true}}`;
          for (let i = 0; i < depth; i++) {
            payload = i % 2 === 0 ? `{"nested":${payload}}` : `[${payload}]`;
          }
          // Prepend an innocuous escaped key too if depth === 0
          if (depth === 0 && safeVal.length > 0) {
            payload = payload.replace('{', `{"safe":${JSON.stringify(safeVal)},`);
          }

          const next = vi.fn().mockResolvedValue(undefined);
          const ctx = mockJsonCtx(payload);
          await expect(json()(ctx, next)).rejects.toBeInstanceOf(BodyParserError);
          expect(next).not.toHaveBeenCalled();
          expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        }
      ),
      { numRuns: 200 }
    );

    expect(JSON.stringify(Object.getOwnPropertyNames(Object.prototype))).toBe(beforeProto);
  });
});
