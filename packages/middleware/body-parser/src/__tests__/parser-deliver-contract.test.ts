import { describe, expect, it, vi } from 'vitest';
import type { BodyParserContext } from '../types.js';
import { createJsonParser } from '../parsers/json.js';
import { createUrlEncodedParser } from '../parsers/urlencoded.js';

type Source = NonNullable<BodyParserContext['bodySource']>;

function contextWith(contentType: string, raw: string): BodyParserContext {
  const bytes = new TextEncoder().encode(raw);
  const source = {
    contentLength: bytes.byteLength,
    contentType,
    consumed: false,
    text: vi.fn(async () => raw),
    buffer: vi.fn(async () => bytes),
    json: vi.fn(async () => JSON.parse(raw) as never),
    readTextIfProvenWithin: vi.fn(async () => raw),
  } as unknown as Source;

  return {
    method: 'POST',
    path: '/',
    headers: { 'content-type': contentType },
    bodySource: source,
  } as unknown as BodyParserContext;
}

const JSON_TYPE = 'application/json';
const FORM_TYPE = 'application/x-www-form-urlencoded';

describe('parser deliver contract', () => {
  describe.each([
    [
      'json',
      () => createJsonParser({ limit: 1024, strict: true, maxDepth: 2 }),
      JSON_TYPE,
      '{"a":1}',
      { a: 1 },
      '{"a":{"b":{"c":1}}}',
      'JSON_DEPTH_EXCEEDED',
    ],
    [
      'urlencoded',
      () => createUrlEncodedParser({ limit: 1024, parameterLimit: 2 }),
      FORM_TYPE,
      'a=1',
      { a: '1' },
      'a=1&b=2&c=3',
      'TOO_MANY_PARAMETERS',
    ],
  ] as const)('%s', (_name, create, contentType, raw, expected, badRaw, badCode) => {
    it('assigns the parsed body and advances the chain once', async () => {
      const ctx = contextWith(contentType, raw);
      const next = vi.fn(async () => undefined);

      await create().deliver(ctx, next);

      expect(ctx.body).toEqual(expected);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('resolves without a next callback', async () => {
      const ctx = contextWith(contentType, raw);

      await expect(create().deliver(ctx)).resolves.toBeUndefined();
      expect(ctx.body).toEqual(expected);
    });

    it('settles only after an asynchronous next resolves', async () => {
      const ctx = contextWith(contentType, raw);
      const order: string[] = [];

      await create().deliver(ctx, async () => {
        await Promise.resolve();
        order.push('next');
      });
      order.push('deliver');

      expect(order).toEqual(['next', 'deliver']);
    });

    it('leaves the body unset and skips the chain when parsing rejects', async () => {
      const ctx = contextWith(contentType, badRaw);
      const next = vi.fn(async () => undefined);

      await expect(create().deliver(ctx, next)).rejects.toMatchObject({
        name: 'BodyParserError',
        code: badCode,
      });

      expect(ctx.body).toBeUndefined();
      expect(next).not.toHaveBeenCalled();
    });
  });
});
