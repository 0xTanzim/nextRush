import { BODY_READER } from '@nextrush/http-codec/symbols';
import type { BodyReaderCarrier } from '@nextrush/types';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { bodyParser, BodyParserError, json } from '../index';
import type { BodyMethod, BodyParserBodySource, BodyParserContext } from '../types';

interface TestContext extends BodyParserContext {
  headers: Record<string, string | undefined>;
  readBody<T = unknown>(): Promise<T>;
}

function createSource(raw: string, contentType = 'application/json'): BodyParserBodySource {
  const bytes = new TextEncoder().encode(raw);
  let consumed = false;
  return {
    async text() {
      consumed = true;
      return raw;
    },
    async buffer(limit?: number) {
      consumed = true;
      if (limit !== undefined && bytes.byteLength > limit) {
        throw new BodyParserError(`Body exceeds limit ${limit}`, 413, 'ENTITY_TOO_LARGE');
      }
      return bytes;
    },
    async json<T>() {
      consumed = true;
      return JSON.parse(raw) as T;
    },
    get consumed() {
      return consumed;
    },
    get contentLength() {
      return bytes.byteLength;
    },
    get contentType() {
      return contentType;
    },
    stream() {
      return new ReadableStream();
    },
  } as BodyParserBodySource;
}

function createCtx(
  raw: string,
  options: { contentType?: string; method?: string } = {}
): TestContext {
  const headers: Record<string, string> = {};
  if (options.contentType !== undefined) headers['content-type'] = options.contentType;
  const source = createSource(raw, options.contentType ?? '');
  const ctx: TestContext = {
    method: options.method ?? 'QUERY',
    path: '/search',
    headers,
    bodySource: source,
    body: undefined,
    readBody<T = unknown>(): Promise<T> {
      const reader = (ctx as BodyReaderCarrier)[BODY_READER];
      return reader === undefined ? Promise.resolve(ctx.body as T) : reader.read<T>();
    },
  };
  return ctx;
}

describe('HTTP QUERY payload handling in @nextrush/body-parser', () => {
  it('parses JSON, urlencoded, and text QUERY bodies eagerly and lazily via readBody()', async () => {
    const jsonCtx = createCtx(JSON.stringify({ filter: 'active' }), {
      contentType: 'application/json',
    });
    await bodyParser()(jsonCtx as never, async () => {});
    expect(jsonCtx.body).toEqual({ filter: 'active' });

    const formCtx = createCtx('q=nextrush&limit=10', {
      contentType: 'application/x-www-form-urlencoded',
    });
    await bodyParser()(formCtx as never, async () => {});
    expect(formCtx.body).toEqual({ q: 'nextrush', limit: '10' });

    const sqlCtx = createCtx('SELECT * FROM users WHERE active = true', {
      contentType: 'application/sql',
    });
    await bodyParser({ text: { type: ['text/plain', 'application/sql'] } })(
      sqlCtx as never,
      async () => {}
    );
    expect(sqlCtx.body).toBe('SELECT * FROM users WHERE active = true');

    const gqlCtx = createCtx('{ users(active: true) { id name } }', {
      contentType: 'application/graphql',
    });
    await bodyParser({ text: { type: ['text/plain', 'application/graphql'] } })(
      gqlCtx as never,
      async () => {}
    );
    expect(gqlCtx.body).toBe('{ users(active: true) { id name } }');

    const lazyCtx = createCtx(JSON.stringify({ page: 2 }), {
      contentType: 'application/json',
    });
    await bodyParser({ lazy: true })(lazyCtx as never, async () => {});
    expect(await lazyCtx.readBody()).toEqual({ page: 2 });
  });

  it('handles empty QUERY body and missing Content-Type cleanly', async () => {
    const emptyJsonCtx = createCtx('', { contentType: 'application/json' });
    await bodyParser()(emptyJsonCtx as never, async () => {});
    expect(emptyJsonCtx.body).toBeUndefined();

    const noCtCtx = createCtx('raw', {});
    await bodyParser()(noCtCtx as never, async () => {});
    expect(noCtCtx.body).toBeUndefined();
  });

  it('guards QUERY against oversized payloads (413), deep JSON (400), and prototype pollution', async () => {
    const bigCtx = createCtx('x'.repeat(200), { contentType: 'application/json' });
    await expect(bodyParser({ limit: 50 })(bigCtx as never, vi.fn())).rejects.toMatchObject({
      status: 413,
    });

    let deep = '1';
    for (let i = 0; i < 70; i++) deep = `{"a":${deep}}`;
    const deepCtx = createCtx(deep, { contentType: 'application/json' });
    await expect(bodyParser()(deepCtx as never, vi.fn())).rejects.toMatchObject({
      status: 400,
    });

    const protoCtx = createCtx('{"__proto__":{"polluted":true},"ok":1}', {
      contentType: 'application/json',
    });
    await expect(bodyParser()(protoCtx as never, async () => {})).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_JSON',
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('includes QUERY in BodyMethod and fails closed (415) on non-identity Content-Encoding for QUERY', async () => {
    expectTypeOf<'QUERY'>().toExtend<BodyMethod>();

    const gzipEager = createCtx('raw-gzip-bytes', { contentType: 'application/json' });
    gzipEager.headers['content-encoding'] = 'gzip';
    await expect(bodyParser()(gzipEager as never, vi.fn())).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_CONTENT_ENCODING',
    });

    const brLazy = createCtx('raw-br-bytes', { contentType: 'application/json' });
    brLazy.headers['content-encoding'] = 'br';
    await bodyParser({ lazy: true })(brLazy as never, async () => {});
    await expect(brLazy.readBody()).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_CONTENT_ENCODING',
    });

    const unmatchedGzip = createCtx('raw-ndjson-gzip', { contentType: 'application/x-ndjson' });
    unmatchedGzip.headers['content-encoding'] = 'gzip';
    const nextUnmatched = vi.fn(async () => {});
    await bodyParser()(unmatchedGzip as never, nextUnmatched);
    expect(nextUnmatched).toHaveBeenCalledTimes(1);

    const standaloneJson = createCtx('raw-deflate-bytes', { contentType: 'application/json' });
    standaloneJson.headers['content-encoding'] = 'deflate';
    await expect(json()(standaloneJson as never, vi.fn())).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_CONTENT_ENCODING',
    });

    const identityCtx = createCtx(JSON.stringify({ ok: true }), {
      contentType: 'application/json',
    });
    identityCtx.headers['content-encoding'] = 'identity';
    await bodyParser()(identityCtx as never, async () => {});
    expect(identityCtx.body).toEqual({ ok: true });
  });
});
