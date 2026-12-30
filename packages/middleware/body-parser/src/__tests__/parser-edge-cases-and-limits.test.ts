import { describe, expect, it, vi } from 'vitest';
import { BODY_READER } from '@nextrush/http-codec/symbols';
import { JSON_FAST_STAGE_KEY } from '@nextrush/stage-meta';
import type { BodyReaderCarrier, Middleware } from '@nextrush/types';
import { assertOptionKeys, ALLOWED_JSON_KEYS } from '../constants.js';
import { BodyParserError, Errors } from '../errors.js';
import { installLazyReader } from '../lazy.js';
import { bodyParser } from '../parsers/combined.js';
import { createDeliver } from '../parsers/deliver.js';
import { json } from '../parsers/json.js';
import { raw } from '../parsers/raw.js';
import { mapBodyReadError, readBody, readBodyTextMapped } from '../parsers/reader.js';
import { text } from '../parsers/text.js';
import { urlencoded } from '../parsers/urlencoded.js';
import type { BodyParserBodySource, BodyParserContext } from '../types.js';
import { extractCharset, isJsonContentType } from '../utils/content-type.js';
import { readHeader } from '../utils/header-value.js';
import { parseUrlEncoded, setNestedValue } from '../utils/url-decode.js';

type BodyParserFn = (ctx: BodyParserContext, next?: () => Promise<void>) => Promise<void>;

function runMw(mw: Middleware, ctx: BodyParserContext, next?: () => Promise<void>): Promise<void> {
  return (mw as unknown as BodyParserFn)(ctx, next);
}

function makeBodySource(
  bytes: Uint8Array,
  overrides: Partial<BodyParserBodySource> & Record<string, unknown> = {}
): BodyParserBodySource {
  return {
    contentLength: bytes.length,
    consumed: false,
    contentType: undefined,
    buffer: () => Promise.resolve(bytes),
    text: () => Promise.resolve(new TextDecoder().decode(bytes)),
    json: <T = unknown>() => Promise.resolve(JSON.parse(new TextDecoder().decode(bytes)) as T),
    ...overrides,
  };
}

function createCtx(
  overrides: Partial<BodyParserContext> & { content?: string | Uint8Array } = {}
): BodyParserContext {
  const { content, ...rest } = overrides;
  const bytes =
    content === undefined
      ? new Uint8Array(0)
      : typeof content === 'string'
        ? new TextEncoder().encode(content)
        : content;
  return {
    method: 'POST',
    path: '/',
    headers: {},
    body: undefined,
    bodySource: makeBodySource(bytes),
    ...rest,
  };
}

function buildDeepMixedJson(depth: number): string {
  let out = '';
  for (let i = 0; i < depth; i++) {
    out += i % 2 === 0 ? '{"a":' : '[';
  }
  out += '1';
  for (let i = depth - 1; i >= 0; i--) {
    out += i % 2 === 0 ? '}' : ']';
  }
  return out;
}

describe('parser edge cases, limits, and error contracts', () => {
  describe('json depth checking and fast-stage error hooks', () => {
    it('accepts >128-level nested objects and arrays with reviver when within maxDepth', async () => {
      const payload = buildDeepMixedJson(135);
      const ctx = createCtx({
        headers: { 'content-type': 'application/json' },
        content: payload,
      });
      const mw = json({ reviver: (_k, v) => v, maxDepth: 200 });
      await runMw(mw, ctx, async () => {});
      expect(typeof ctx.body).toBe('object');
      expect(ctx.body).not.toBeNull();
    });

    it('rejects >128-level nested objects and arrays with reviver when exceeding maxDepth', async () => {
      const payload = buildDeepMixedJson(135);
      const ctx = createCtx({
        headers: { 'content-type': 'application/json' },
        content: payload,
      });
      const mw = json({ reviver: (_k, v) => v, maxDepth: 130 });
      await expect(runMw(mw, ctx, async () => {})).rejects.toMatchObject({
        name: 'BodyParserError',
        status: 400,
        code: 'JSON_DEPTH_EXCEEDED',
      });
    });

    it('checks nested arrays recursively below the iterative depth threshold with reviver', async () => {
      const okPayload = buildDeepMixedJson(10);
      const okCtx = createCtx({
        headers: { 'content-type': 'application/json' },
        content: okPayload,
      });
      await runMw(json({ reviver: (_k, v) => v, maxDepth: 20 }), okCtx, async () => {});
      expect(okCtx.body).not.toBeUndefined();

      const deepCtx = createCtx({
        headers: { 'content-type': 'application/json' },
        content: buildDeepMixedJson(25),
      });
      await expect(
        runMw(json({ reviver: (_k, v) => v, maxDepth: 10 }), deepCtx, async () => {})
      ).rejects.toMatchObject({
        status: 400,
        code: 'JSON_DEPTH_EXCEEDED',
      });
    });

    it('exposes unsupportedEncoding and mapError hooks on JSON fast stage metadata', () => {
      const mw = json();
      const meta = (
        mw as unknown as Record<
          symbol,
          | {
              unsupportedEncoding: (raw: string) => BodyParserError;
              mapError: (err: unknown) => Error;
            }
          | undefined
        >
      )[JSON_FAST_STAGE_KEY];
      expect(meta).toBeDefined();
      const encErr = meta?.unsupportedEncoding(' gzip ');
      expect(encErr).toBeInstanceOf(BodyParserError);
      expect(encErr?.status).toBe(415);
      expect(encErr?.code).toBe('UNSUPPORTED_CONTENT_ENCODING');
      expect(encErr?.message).toContain('"gzip"');

      const mapped = meta?.mapError(new Error('stream failed'));
      expect(mapped).toBeInstanceOf(BodyParserError);
      expect((mapped as BodyParserError).code).toBe('BODY_READ_ERROR');
    });

    it('exposes JSON fast stage metadata on combined bodyParser() only when eligible', () => {
      const getMeta = (mw: unknown) =>
        (
          mw as Record<
            symbol,
            | {
                limitBytes: number;
                parse: (text: string) => unknown;
                unsupportedEncoding: (raw: string) => BodyParserError;
              }
            | undefined
          >
        )[JSON_FAST_STAGE_KEY];

      const defaultMeta = getMeta(bodyParser());
      expect(defaultMeta).toBeDefined();
      expect(defaultMeta?.parse('{"ok":true}')).toEqual({ ok: true });
      expect(() => defaultMeta?.parse('{"__proto__":{"polluted":1}}')).toThrow(BodyParserError);

      const limitedMeta = getMeta(bodyParser({ limit: '4kb', onUnsupportedContentType: 'reject' }));
      expect(limitedMeta?.limitBytes).toBe(4096);

      expect(getMeta(bodyParser({ json: false }))).toBeUndefined();
      expect(getMeta(bodyParser({ lazy: true }))).toBeUndefined();
      expect(getMeta(bodyParser({ json: { rawBody: true } }))).toBeUndefined();
      expect(getMeta(bodyParser({ json: { verify: () => {} } }))).toBeUndefined();
      expect(getMeta(bodyParser({ json: { reviver: (_k, v) => v } }))).toBeUndefined();
      expect(getMeta(bodyParser({ json: { type: 'application/vnd.api+json' } }))).toBeUndefined();
    });

    it('resolves cleanly when next is omitted on bodyless, unmatched, and lazy json calls', async () => {
      const mw = json();
      await expect(runMw(mw, createCtx({ method: 'GET' }))).resolves.toBeUndefined();
      await expect(
        runMw(mw, createCtx({ headers: { 'content-type': 'text/plain' }, content: 'hi' }))
      ).resolves.toBeUndefined();

      const lazyCtx = createCtx({
        headers: { 'content-type': 'application/json' },
        content: '{"ok":true}',
      });
      await expect(runMw(json({ lazy: true }), lazyCtx)).resolves.toBeUndefined();
      const reader = (lazyCtx as BodyParserContext & BodyReaderCarrier)[BODY_READER];
      expect(await reader?.read()).toEqual({ ok: true });
    });
  });

  describe('combined bodyParser lazy mode, single-string types, and omitted next', () => {
    it('supports lazy parsing for urlencoded, text, and raw bodies', async () => {
      const mw = bodyParser({ lazy: true, text: {}, raw: {} });

      const formCtx = createCtx({
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        content: 'a=1&b=2',
      });
      await runMw(mw, formCtx);
      const formReader = (formCtx as BodyParserContext & BodyReaderCarrier)[BODY_READER];
      expect(await formReader?.read()).toEqual({ a: '1', b: '2' });

      const textCtx = createCtx({
        headers: { 'content-type': 'text/plain' },
        content: 'hello',
      });
      await runMw(mw, textCtx);
      const textReader = (textCtx as BodyParserContext & BodyReaderCarrier)[BODY_READER];
      expect(await textReader?.read()).toBe('hello');

      const rawCtx = createCtx({
        headers: { 'content-type': 'application/octet-stream' },
        content: new Uint8Array([1, 2, 3]),
      });
      await runMw(mw, rawCtx);
      const rawReader = (rawCtx as BodyParserContext & BodyReaderCarrier)[BODY_READER];
      const buf = await rawReader?.read<Uint8Array>();
      expect(buf).toBeInstanceOf(Uint8Array);
      expect([...buf!]).toEqual([1, 2, 3]);
    });

    it('normalizes single-string type option and handles omitted next', async () => {
      const mw = bodyParser({
        text: { type: 'text/csv' },
      });

      const csvCtx = createCtx({
        headers: { 'content-type': 'text/csv' },
        content: 'a,b\n1,2',
      });
      await runMw(mw, csvCtx);
      expect(csvCtx.body).toBe('a,b\n1,2');

      await expect(runMw(mw, createCtx({ method: 'GET' }))).resolves.toBeUndefined();
      await expect(runMw(mw, createCtx({ headers: {} }))).resolves.toBeUndefined();
      await expect(
        runMw(mw, createCtx({ headers: { 'content-type': 'application/xml' }, content: '<x/>' }))
      ).resolves.toBeUndefined();

      const lazyJsonCtx = createCtx({
        headers: { 'content-type': 'application/json' },
        content: '{"v":1}',
      });
      await runMw(bodyParser({ lazy: true }), lazyJsonCtx);
      expect(
        await (lazyJsonCtx as BodyParserContext & BodyReaderCarrier)[BODY_READER]?.read()
      ).toEqual({ v: 1 });
    });
  });

  describe('raw, text, urlencoded, and deliver standalone options', () => {
    it('supports raw lazy mode and omitted next', async () => {
      const eager = raw();
      await expect(runMw(eager, createCtx({ method: 'HEAD' }))).resolves.toBeUndefined();
      await expect(
        runMw(eager, createCtx({ headers: { 'content-type': 'text/plain' }, content: 'x' }))
      ).resolves.toBeUndefined();

      const eagerCtx = createCtx({
        headers: { 'content-type': 'application/octet-stream' },
        content: new Uint8Array([9, 8]),
      });
      await runMw(eager, eagerCtx);
      expect([...(eagerCtx.body as Uint8Array)]).toEqual([9, 8]);

      const lazyCtx = createCtx({
        headers: { 'content-type': 'application/octet-stream' },
        content: new Uint8Array([4, 5]),
      });
      await runMw(raw({ lazy: true }), lazyCtx);
      const result = await (
        lazyCtx as BodyParserContext & BodyReaderCarrier
      )[BODY_READER]?.read<Uint8Array>();
      expect(result).toBeInstanceOf(Uint8Array);
      expect([...result!]).toEqual([4, 5]);
      expect([...(lazyCtx.rawBody as Uint8Array)]).toEqual([4, 5]);
    });

    it('supports text single-string type and omitted next for utf-8 and non-utf-8', async () => {
      const mw = text({ type: 'text/markdown' });
      await expect(runMw(mw, createCtx({ method: 'GET' }))).resolves.toBeUndefined();
      await expect(
        runMw(mw, createCtx({ headers: { 'content-type': 'application/json' }, content: '{}' }))
      ).resolves.toBeUndefined();

      const utf8Ctx = createCtx({
        headers: { 'content-type': 'text/markdown' },
        content: '# hi',
      });
      await runMw(mw, utf8Ctx);
      expect(utf8Ctx.body).toBe('# hi');

      const latinCtx = createCtx({
        headers: { 'content-type': 'text/markdown; charset=latin1' },
        content: new Uint8Array([0x68, 0x69]),
      });
      await runMw(mw, latinCtx);
      expect(latinCtx.body).toBe('hi');

      const lazyCtx = createCtx({
        headers: { 'content-type': 'text/markdown' },
        content: 'lazy',
      });
      await runMw(text({ type: 'text/markdown', lazy: true }), lazyCtx);
      expect(await (lazyCtx as BodyParserContext & BodyReaderCarrier)[BODY_READER]?.read()).toBe(
        'lazy'
      );
    });

    it('supports urlencoded lazy mode, single-string type, and omitted next', async () => {
      const mw = urlencoded({ type: 'application/x-custom-form' });
      await expect(runMw(mw, createCtx({ method: 'GET' }))).resolves.toBeUndefined();
      await expect(
        runMw(mw, createCtx({ headers: { 'content-type': 'text/plain' }, content: 'a=1' }))
      ).resolves.toBeUndefined();

      const lazyCtx = createCtx({
        headers: { 'content-type': 'application/x-custom-form' },
        content: 'k=v',
      });
      await runMw(urlencoded({ type: 'application/x-custom-form', lazy: true }), lazyCtx);
      expect(await (lazyCtx as BodyParserContext & BodyReaderCarrier)[BODY_READER]?.read()).toEqual(
        { k: 'v' }
      );
    });

    it('delivers byte-backed bodies when next is omitted', async () => {
      const deliver = createDeliver(
        true,
        1024,
        (s) => s,
        async () => ({ delivered: true })
      );
      const ctx = createCtx();
      await expect(deliver(ctx)).resolves.toBeUndefined();
      expect(ctx.body).toEqual({ delivered: true });
    });
  });

  describe('reader fallback, error mapping, and lazy reader idempotency', () => {
    it('returns existing BodyParserError unchanged from mapBodyReadError', () => {
      const original = Errors.invalidJson('bad');
      expect(mapBodyReadError(original, 100)).toBe(original);
    });

    it('returns empty bytes/text when bodySource is undefined', async () => {
      const ctx = createCtx({ bodySource: undefined });
      const bytes = await readBody(ctx, 100);
      expect(bytes.length).toBe(0);

      const transformed = await readBodyTextMapped(ctx, 100, (t) => `len:${t.length}`);
      expect(transformed).toBe('len:0');
    });

    it('rejects readBody on unsupported content-encoding and sync throw from buffer()', async () => {
      const encCtx = createCtx({ headers: { 'content-encoding': 'br' } });
      await expect(readBody(encCtx, 100)).rejects.toMatchObject({
        status: 415,
        code: 'UNSUPPORTED_CONTENT_ENCODING',
      });

      const throwCtx = createCtx({
        bodySource: makeBodySource(new Uint8Array(2), {
          contentLength: 2,
          buffer: () => {
            throw new Error('sync read failure');
          },
        }),
      });
      await expect(readBody(throwCtx, 100)).rejects.toMatchObject({
        status: 400,
        code: 'BODY_READ_ERROR',
      });
    });

    it('respects _parsedContentLength marker without re-parsing invalid header', async () => {
      const ctx = createCtx({
        headers: { 'content-length': '999999' },
        bodySource: makeBodySource(new TextEncoder().encode('ok'), {
          contentLength: undefined,
          _parsedContentLength: true,
        }),
      });
      const bytes = await readBody(ctx, 10);
      expect(new TextDecoder().decode(bytes)).toBe('ok');
    });

    it('uses readTextMappedWithin decline fallback and enforces limit', async () => {
      const okCtx = createCtx({
        bodySource: makeBodySource(new TextEncoder().encode('hi'), {
          contentLength: 2,
          readTextMappedWithin: (
            _limit: number,
            _transform: (t: string) => unknown,
            _onErr: (e: unknown) => never,
            onDeclined: () => Promise<unknown>
          ) => onDeclined(),
        }),
      });
      expect(await readBodyTextMapped(okCtx, 10, (s) => s.toUpperCase())).toBe('HI');

      const bigCtx = createCtx({
        bodySource: makeBodySource(new TextEncoder().encode('0123456789X'), {
          contentLength: 2,
          readTextMappedWithin: (
            _limit: number,
            _transform: (t: string) => unknown,
            _onErr: (e: unknown) => never,
            onDeclined: () => Promise<unknown>
          ) => onDeclined(),
        }),
      });
      await expect(readBodyTextMapped(bigCtx, 5, (s) => s)).rejects.toMatchObject({
        status: 413,
        code: 'ENTITY_TOO_LARGE',
      });
    });

    it('catches synchronous throws in readTextMappedWithin', async () => {
      const ctx = createCtx({
        bodySource: makeBodySource(new Uint8Array(0), {
          contentLength: 2,
          readTextMappedWithin: () => {
            throw new Error('boom');
          },
        }),
      });
      await expect(readBodyTextMapped(ctx, 10, (s) => s)).rejects.toMatchObject({
        status: 400,
        code: 'BODY_READ_ERROR',
      });
    });

    it('keeps the first lazy reader when installLazyReader is called twice', async () => {
      const ctx = createCtx();
      const first = vi.fn(async () => 'first');
      const second = vi.fn(async () => 'second');
      installLazyReader(ctx, first);
      installLazyReader(ctx, second);
      const reader = (ctx as BodyParserContext & BodyReaderCarrier)[BODY_READER];
      expect(await reader?.read()).toBe('first');
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).not.toHaveBeenCalled();
    });
  });

  describe('errors, constants, content-type, header, and url-decode helpers', () => {
    it('constructs 5xx BodyParserError with cause and non-exposed flag', () => {
      const root = new Error('root cause');
      const err = new BodyParserError('internal', 500, 'BODY_READ_ERROR', root);
      expect(err.expose).toBe(false);
      expect(err.cause).toBe(root);
    });

    it('creates requestClosed, requestAborted, unsupportedCharset, and bodyNotRead errors', () => {
      expect(Errors.requestClosed()).toMatchObject({ status: 400, code: 'REQUEST_CLOSED' });
      expect(Errors.requestAborted()).toMatchObject({ status: 400, code: 'REQUEST_ABORTED' });
      expect(Errors.unsupportedCharset('ebcdic')).toMatchObject({
        status: 415,
        code: 'UNSUPPORTED_CHARSET',
      });
      expect(Errors.bodyNotRead()).toMatchObject({
        status: 500,
        code: 'BODY_NOT_READ',
        expose: false,
      });
    });

    it('rejects non-object options in assertOptionKeys', () => {
      expect(() => assertOptionKeys(null, ALLOWED_JSON_KEYS, 'json')).toThrow(TypeError);
      expect(() => assertOptionKeys([], ALLOWED_JSON_KEYS, 'json')).toThrow(TypeError);
    });

    it('handles array headers in readHeader and edge inputs in content-type helpers', () => {
      const ctx = createCtx({ headers: { 'x-test': ['first', 'second'] } });
      expect(readHeader(ctx, 'x-test')).toBe('first');
      expect(isJsonContentType('application/json')).toBe(true);
      expect(isJsonContentType('application/xml')).toBe(false);
      expect(extractCharset(undefined)).toBeUndefined();
    });

    it('handles url-decode empty/non-numeric brackets, array push, and slow-path parameterLimit', () => {
      const bag: Record<string, unknown> = {};
      setNestedValue(bag, '[]', 'ignored');
      expect(Object.keys(bag)).toHaveLength(0);

      setNestedValue(bag, 'items[0][foo]', 'bar');
      expect(bag.items).toEqual([{ foo: 'bar' }]);

      setNestedValue(bag, 'items[notnum]', 'skip');
      setNestedValue(bag, 'items[notnum][deep]', 'skip');
      expect(bag.items).toEqual([{ foo: 'bar' }]);

      setNestedValue(bag, 'list[0][]', 'a');
      setNestedValue(bag, 'list[0][]', 'b');
      expect(bag.list).toEqual([['a', 'b']]);

      expect(() => parseUrlEncoded('a%20b=1&c=2&d=3', true, 2)).toThrow(BodyParserError);
      try {
        parseUrlEncoded('a%20b=1&c=2&d=3', true, 2);
      } catch (err) {
        expect(err).toMatchObject({ status: 413, code: 'TOO_MANY_PARAMETERS' });
      }
    });
  });
});
