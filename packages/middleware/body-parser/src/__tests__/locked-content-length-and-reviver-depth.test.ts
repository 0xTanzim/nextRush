import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Context } from '@nextrush/types';
import { json } from '../parsers/json.js';
import type { BodyParserContext } from '../types.js';

const asCtx = (c: BodyParserContext): Context => c as unknown as Context;

describe('locked Content-Length authority and reviver maxDepth enforcement', () => {
  it('trusts ctx.bodyLength over mutated request Content-Length header in readBodyTextMapped', async () => {
    const body = '{"a":1}';
    let receivedHeaderRead = false;
    const ctx = {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': '9999',
      },
      bodyLength: body.length,
      get(name: string) {
        if (name.toLowerCase() === 'content-length') {
          receivedHeaderRead = true;
          return '9999';
        }
        if (name.toLowerCase() === 'content-type') return 'application/json';
        return undefined;
      },
      _readTextFastWithin<T>(
        _limit: number,
        transform: (text: string) => T | PromiseLike<T>
      ) {
        return Promise.resolve(transform(body));
      },
    } as unknown as BodyParserContext;

    const mw = json({ limit: 100 });
    await mw(asCtx(ctx), async () => undefined);
    expect(ctx.body).toEqual({ a: 1 });
    expect(receivedHeaderRead).toBe(false);
  });

  it('rejects reviver-expanded depth even when input JSON string is shorter than 2*(maxDepth+1)', async () => {
    const mw = json({
      maxDepth: 4,
      reviver: (key, value) => {
        if (key === 'a') {
          return { l1: { l2: { l3: { l4: { l5: { l6: value } } } } } };
        }
        return value;
      },
    });
    const payload = '{"a":1}';
    const ctx = {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(payload.length),
      },
      get: (name: string) =>
        name.toLowerCase() === 'content-type'
          ? 'application/json'
          : name.toLowerCase() === 'content-length'
            ? String(payload.length)
            : undefined,
      bodySource: {
        contentLength: payload.length,
        buffer: async () => new TextEncoder().encode(payload),
        text: async () => payload,
        json: async () => JSON.parse(payload),
        stream: () => new ReadableStream(),
        consumed: false,
      },
    } as unknown as BodyParserContext;

    await expect(mw(asCtx(ctx), async () => undefined)).rejects.toMatchObject({
      code: 'JSON_DEPTH_EXCEEDED',
      status: 400,
    });
  });

  it('enforces maxDepth for any reviver expansion across seeded depths', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 10 }), async (extraDepth) => {
        const maxDepth = 5;
        const mw = json({
          maxDepth,
          reviver: (key, value) => {
            if (key !== 'a') return value;
            let wrapped: unknown = value;
            for (let i = 0; i < extraDepth; i++) wrapped = { n: wrapped };
            return wrapped;
          },
        });
        const payload = '{"a":1}';
        const ctx = {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': String(payload.length),
          },
          get: (name: string) =>
            name.toLowerCase() === 'content-type'
              ? 'application/json'
              : name.toLowerCase() === 'content-length'
                ? String(payload.length)
                : undefined,
          bodySource: {
            contentLength: payload.length,
            buffer: async () => new TextEncoder().encode(payload),
            text: async () => payload,
            json: async () => JSON.parse(payload),
            stream: () => new ReadableStream(),
            consumed: false,
          },
        } as unknown as BodyParserContext;

        const totalDepth = 1 + extraDepth;
        if (totalDepth > maxDepth) {
          await expect(mw(asCtx(ctx), async () => undefined)).rejects.toMatchObject({
            code: 'JSON_DEPTH_EXCEEDED',
          });
        } else {
          await expect(mw(asCtx(ctx), async () => undefined)).resolves.toBeUndefined();
        }
      }),
      { seed: 20261228, numRuns: 20 }
    );
  });
});
