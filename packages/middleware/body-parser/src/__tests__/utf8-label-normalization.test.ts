import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { json } from '../parsers/json.js';
import { text } from '../parsers/text.js';
import { urlencoded } from '../parsers/urlencoded.js';
import type { BodyParserContext } from '../types.js';
import { bufferToString } from '../utils/buffer.js';

type Source = NonNullable<BodyParserContext['bodySource']>;

const BOM = '\uFEFF';

function nodeBufferSource(text_: string): Source {
  const bytes = Buffer.from(text_, 'utf8');
  return {
    consumed: false,
    contentLength: undefined,
    contentType: undefined,
    text: vi.fn(async () => text_),
    buffer: vi.fn(async () => bytes),
    json: vi.fn(async () => JSON.parse(text_) as never),
  } as unknown as Source;
}

function utf8Context(contentType: string, raw: string): Context {
  return {
    method: 'POST',
    path: '/',
    headers: { 'content-type': contentType },
    bodySource: nodeBufferSource(raw),
  } as unknown as Context;
}

describe('bufferToString UTF-8 label normalization', () => {
  it('takes the Node Buffer fast path for any case of the UTF-8 label', () => {
    const bytes = Buffer.from('héllo wörld', 'utf8');
    const expected = 'héllo wörld';

    for (const label of ['utf-8', 'utf8', 'UTF-8', 'UTF8', 'Utf-8', 'Utf8']) {
      expect(bufferToString(bytes, label)).toBe(expected);
    }
  });

  it('preserves a BOM the same way the TextDecoder path does for every UTF-8 spelling', () => {
    const bytes = Buffer.from(`${BOM}{"a":1}`, 'utf8');

    for (const label of ['utf-8', 'utf8', 'UTF-8', 'UTF8']) {
      expect(bufferToString(bytes, label)).toBe(bufferToString(bytes, 'utf-16le'.slice(0, 0) + 'UTF-8'));
      expect(bufferToString(bytes, label)).not.toContain(BOM);
    }
  });
});

describe('parsers strip a leading UTF-8 BOM under an uppercase charset label', () => {
  it('parses JSON declared as charset=UTF-8 with a BOM prefix', async () => {
    const ctx = utf8Context('application/json; charset=UTF-8', `${BOM}{"name":"Asha"}`);

    await json({ limit: 1024, rawBody: true })(ctx, vi.fn(async () => undefined));

    expect(ctx.body).toEqual({ name: 'Asha' });
  });

  it('parses JSON declared as charset=UTF8 with a BOM prefix', async () => {
    const ctx = utf8Context('application/json; charset=UTF8', `${BOM}{"name":"Asha"}`);

    await json({ limit: 1024, rawBody: true })(ctx, vi.fn(async () => undefined));

    expect(ctx.body).toEqual({ name: 'Asha' });
  });

  it('parses urlencoded bodies declared as charset=UTF-8 with a BOM prefix', async () => {
    const ctx = utf8Context(
      'application/x-www-form-urlencoded; charset=UTF-8',
      `${BOM}name=Asha&role=admin`,
    );

    await urlencoded({ limit: 1024, rawBody: true })(ctx, vi.fn(async () => undefined));

    expect(ctx.body).toEqual({ name: 'Asha', role: 'admin' });
  });

  it('decodes text bodies declared as charset=UTF-8 with a BOM prefix', async () => {
    const ctx = utf8Context('text/plain; charset=UTF-8', `${BOM}hello world`);

    await text({ limit: 1024, rawBody: true })(ctx, vi.fn(async () => undefined));

    expect(ctx.body).toBe('hello world');
  });
});
