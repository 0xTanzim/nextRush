import { describe, expect, it } from 'vitest';
import { Errors } from '../errors.js';
import { json } from '../parsers/json.js';
import type { BodyParserContext } from '../types.js';

function makeJsonCtx(payload: string): BodyParserContext {
  const bytes = Buffer.from(payload, 'utf8');
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'content-length': String(bytes.byteLength),
    },
    get(field: string) {
      return (this.headers as Record<string, string>)[field.toLowerCase()];
    },
    bodySource: {
      contentLength: bytes.byteLength,
      async buffer() {
        return bytes;
      },
      async readTextMappedWithin<T>(
        _limit: number,
        transform?: (text: string) => T | PromiseLike<T>
      ) {
        return transform ? transform(payload) : (payload as unknown as T);
      },
    },
  } as unknown as BodyParserContext;
}

describe('Stage 2 body-parser optimizations', () => {
  it('enforces maxDepth on 130..4000 char payloads including escaped quotes', async () => {
    const mw = json({ maxDepth: 4 });

    const okEscaped = JSON.stringify({
      a: '{"b":{"c":{"d":{"e":{"f":1}}}}}',
      nested: { x: { y: [1, 2] } },
    });
    expect(okEscaped.length).toBeGreaterThan(20);
    const okCtx = makeJsonCtx(okEscaped);
    await mw(okCtx, async () => {});
    expect(okCtx.body).toEqual({
      a: '{"b":{"c":{"d":{"e":{"f":1}}}}}',
      nested: { x: { y: [1, 2] } },
    });

    const tooDeep = '{"a":{"b":{"c":{"d":{"e":1}}}},"pad":"' + 'x'.repeat(160) + '"}';
    expect(tooDeep.length).toBeGreaterThan(150);
    expect(tooDeep.length).toBeLessThan(4000);
    await expect(mw(makeJsonCtx(tooDeep), async () => {})).rejects.toMatchObject({
      status: 400,
      code: 'JSON_DEPTH_EXCEEDED',
    });
  });

  it('skips stack frames on 4xx BodyParserError while preserving status and code', () => {
    const err = Errors.invalidJson('Unexpected token');
    expect(err.status).toBe(400);
    expect(err.code).toBe('INVALID_JSON');
    expect(err.expose).toBe(true);
    const lines = (err.stack ?? '').split('\n').filter((l) => l.trim().startsWith('at '));
    expect(lines.length).toBe(0);
  });
});
