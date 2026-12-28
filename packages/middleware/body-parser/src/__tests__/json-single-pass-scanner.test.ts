import * as fc from 'fast-check';
import { scanJsonDepthAndEscape } from '@nextrush/http-codec/json';
import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { bodyParser } from '../parsers/combined.js';
import type { BodyParserContext } from '../types.js';

function makeJsonCtx(payload: string, contentType = 'application/json'): Context {
  const bytes = new TextEncoder().encode(payload);
  let consumed = false;
  return {
    method: 'POST',
    path: '/items',
    headers: {
      'content-type': contentType,
      'content-length': String(bytes.byteLength),
    },
    bodySource: {
      consumed: false,
      contentLength: bytes.byteLength,
      contentType,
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

function referenceJsonDepth(raw: string): number {
  let depth = 0;
  let maxDepth = 0;
  let inString = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inString) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{' || ch === '[') {
      depth += 1;
      if (depth > maxDepth) maxDepth = depth;
    } else if ((ch === '}' || ch === ']') && depth > 0) {
      depth -= 1;
    }
  }
  return maxDepth;
}

function referenceHasProtoKey(value: unknown): boolean {
  const seen = new WeakSet<object>();
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (typeof cur !== 'object' || cur === null || seen.has(cur)) continue;
    seen.add(cur);
    if (Array.isArray(cur)) {
      for (const item of cur) stack.push(item);
      continue;
    }
    for (const key of Object.keys(cur as Record<string, unknown>)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true;
      stack.push((cur as Record<string, unknown>)[key]);
    }
  }
  return false;
}

function nestedObject(depth: number): string {
  return '{"a":'.repeat(depth) + '1' + '}'.repeat(depth);
}

describe('single-pass JSON depth and escaped prototype-key scanner', () => {
  it('parses a 100-item flat JSON array at default maxDepth without bracket-count rescanning', async () => {
    const payload = JSON.stringify(Array.from({ length: 100 }, (_, id) => ({ id })));
    const ctx = makeJsonCtx(payload);
    const next = vi.fn().mockResolvedValue(undefined);
    const indexOfSpy = vi.spyOn(String.prototype, 'indexOf');

    try {
      await bodyParser()(ctx, next);
      const braceScans = indexOfSpy.mock.calls.filter(([needle]) => needle === '{' || needle === '[');
      expect(braceScans.length).toBe(0);
    } finally {
      indexOfSpy.mockRestore();
    }

    expect(next).toHaveBeenCalledTimes(1);
    expect(Array.isArray(ctx.body)).toBe(true);
    expect((ctx.body as unknown[]).length).toBe(100);
    expect(referenceJsonDepth(payload)).toBe(2);
  });

  it('rejects a 33-level nested object with 400 while allowing a 32-level object', async () => {
    const parser = bodyParser({ json: { maxDepth: 32 } });
    const ctxOk = makeJsonCtx(nestedObject(32));
    const nextOk = vi.fn().mockResolvedValue(undefined);
    await parser(ctxOk, nextOk);
    expect(nextOk).toHaveBeenCalledTimes(1);

    const ctxTooDeep = makeJsonCtx(nestedObject(33));
    await expect(parser(ctxTooDeep, vi.fn())).rejects.toMatchObject({
      status: 400,
      code: 'JSON_DEPTH_EXCEEDED',
    });
  });

  it('rejects Unicode-escaped __proto__, constructor, and prototype without polluting Object.prototype', async () => {
    const hostilePayloads = [
      '{"\\u005f\\u005fproto__":{"admin":true}}',
      '{"constructor":{"prototype":{"x":1}}}',
      '{"prototype":{"polluted":true}}',
    ];

    for (const payload of hostilePayloads) {
      const ctx = makeJsonCtx(payload);
      await expect(bodyParser()(ctx, vi.fn())).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_JSON',
      });
    }

    expect(({} as Record<string, unknown>).admin).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('parses benign plain text with comparison operators and non-prototype escapes', async () => {
    const benignPayload = '{"note":"5 > 3 and \\u0020 ok","brackets":"{{[[[[[}}}}]]]"}';

    const ctx = makeJsonCtx(benignPayload);
    const next = vi.fn().mockResolvedValue(undefined);
    await bodyParser()(ctx, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.body).toEqual({ note: '5 > 3 and   ok', brackets: '{{[[[[[}}}}]]]' });
  });

  it('matches an independent reference oracle for nesting depth and prototype-key risk (seeded fast-check)', async () => {
    const safeKey = fc.constantFrom('a', 'b', 'note', 'items', 'val', 'x_1');
    const safeVal = fc.oneof(
      fc.integer({ min: -100, max: 100 }),
      fc.boolean(),
      fc.constantFrom('5 > 3', 'hello\\u0020world', '{{[[', 'ok', 'a\\"b')
    );
    const jsonArb = fc.letrec((tie) => ({
      node: fc.oneof(
        { depthSize: 'small' },
        safeVal,
        fc.array(tie('node'), { maxLength: 4 }),
        fc.dictionary(safeKey, tie('node'), { maxKeys: 4 })
      ),
    })).node;

    await fc.assert(
      fc.property(jsonArb, fc.integer({ min: 1, max: 8 }), (value, maxDepth) => {
        const raw = JSON.stringify(value);
        const expectedDepth = referenceJsonDepth(raw);
        const scan = scanJsonDepthAndEscape(raw, maxDepth);

        expect(scan.maxDepthSeen).toBe(expectedDepth);
        expect(scan.depthExceeded).toBe(expectedDepth > maxDepth);

        const parsed: unknown = JSON.parse(raw);
        if (referenceHasProtoKey(parsed)) {
          expect(scan.hasProtoRisk).toBe(true);
        }
      }),
      { seed: 20261228, numRuns: 200 }
    );
  });

  it('enforces scanJsonDepthAndEscape proto risk on arbitrary escaped forbidden keys', async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(
          '{"\\u005f\\u005fproto__":1}',
          '{"__\\u0070roto__":1}',
          '{"\\u0063onstructor":{}}',
          '{"\\u0070rototype":{}}'
        ),
        (payload) => {
          const scan = scanJsonDepthAndEscape(payload, 32);
          expect(scan.hasProtoRisk).toBe(true);
          expect(referenceHasProtoKey(JSON.parse(payload))).toBe(true);
        }
      ),
      { seed: 20261229, numRuns: 20 }
    );
  });
});
