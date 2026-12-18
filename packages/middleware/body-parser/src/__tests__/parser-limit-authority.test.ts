import { describe, expect, it } from 'vitest';
import { readBody, readBodyTextMapped } from '../parsers/reader.js';
import type { BodyParserContext } from '../types.js';

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function fakeContext(
  body: string,
  overrides: Partial<BodyParserContext> & { contentLength?: number | undefined } = {}
): BodyParserContext {
  const contentLength = overrides.contentLength;
  return {
    method: 'POST',
    path: '/',
    headers:
      contentLength === undefined
        ? { 'content-type': 'application/json' }
        : { 'content-type': 'application/json', 'content-length': String(contentLength) },
    bodySource: {
      text: () => Promise.resolve(body),
      buffer: (limit?: number) => {
        const data = bytes(body);
        if (limit !== undefined && data.length > limit) {
          return Promise.reject(
            Object.assign(new Error('too large'), { name: 'BodyTooLargeError' })
          );
        }
        return Promise.resolve(data);
      },
      json: <T = unknown>() => Promise.resolve(JSON.parse(body) as T),
      consumed: false,
      contentLength,
      contentType: 'application/json',
    },
  };
}

describe('readBodyTextMapped keeps the parser limit authoritative per body', () => {
  it('rejects a body above the parser limit through the metadata gate', async () => {
    const ctx = fakeContext('x'.repeat(2048), { contentLength: 2048 });

    await expect(
      readBodyTextMapped(ctx, 64, (text) => text)
    ).rejects.toMatchObject({ status: 413, code: 'ENTITY_TOO_LARGE' });
  });

  it('accepts a body inside the parser limit', async () => {
    const payload = '{"ok":true}';
    const ctx = fakeContext(payload, { contentLength: payload.length });

    await expect(readBodyTextMapped(ctx, 1024, (text) => text)).resolves.toBe(payload);
  });

  it('rejects an over-limit buffer read through the body source', async () => {
    const ctx = fakeContext('y'.repeat(2048));

    await expect(readBody(ctx, 64)).rejects.toMatchObject({ status: 413 });
  });
});
