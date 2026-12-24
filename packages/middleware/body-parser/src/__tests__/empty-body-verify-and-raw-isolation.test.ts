import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createJsonParser } from '../parsers/json.js';
import { createRawParser } from '../parsers/raw.js';
import { createTextParser } from '../parsers/text.js';
import { createUrlEncodedParser } from '../parsers/urlencoded.js';
import { toRawBody } from '../utils/buffer.js';
import type { BodyParserContext } from '../types.js';

function makeContext(contentType: string, bytes: Uint8Array, method = 'POST'): BodyParserContext {
  const headers: Record<string, string> = {
    'content-type': contentType,
    'content-length': String(bytes.byteLength),
  };
  let consumed = false;
  return {
    method,
    headers,
    get(name: string) {
      return headers[name.toLowerCase()];
    },
    bodySource: {
      get consumed() {
        return consumed;
      },
      contentLength: bytes.byteLength,
      contentType,
      async buffer() {
        consumed = true;
        return bytes;
      },
      async text() {
        consumed = true;
        return new TextDecoder().decode(bytes);
      },
      async json() {
        consumed = true;
        return JSON.parse(new TextDecoder().decode(bytes));
      },
    },
  } as unknown as BodyParserContext;
}

describe('empty-body verify() and immutable rawBody isolation', () => {
  it('invokes verify() exactly once on 0-byte POST across json, urlencoded, text, and raw parsers', async () => {
    const cases = [
      {
        name: 'json',
        contentType: 'application/json',
        expectedEncoding: 'utf-8',
        expectedBody: undefined,
        create: (verify: NonNullable<Parameters<typeof createJsonParser>[0]>['verify']) =>
          createJsonParser({ verify, rawBody: true }).middleware,
      },
      {
        name: 'urlencoded',
        contentType: 'application/x-www-form-urlencoded',
        expectedEncoding: 'utf-8',
        expectedBody: {},
        create: (verify: NonNullable<Parameters<typeof createUrlEncodedParser>[0]>['verify']) =>
          createUrlEncodedParser({ verify, rawBody: true }).middleware,
      },
      {
        name: 'text',
        contentType: 'text/plain',
        expectedEncoding: 'utf-8',
        expectedBody: '',
        create: (verify: NonNullable<Parameters<typeof createTextParser>[0]>['verify']) =>
          createTextParser({ verify, rawBody: true }).middleware,
      },
      {
        name: 'raw',
        contentType: 'application/octet-stream',
        expectedEncoding: 'binary',
        expectedBody: new Uint8Array(0),
        create: (verify: NonNullable<Parameters<typeof createRawParser>[0]>['verify']) =>
          createRawParser({ verify }).middleware,
      },
    ] as const;

    for (const c of cases) {
      let calls = 0;
      let observedBytes: Uint8Array | undefined;
      let observedEncoding: string | undefined;
      const mw = c.create((_ctx, buf, encoding) => {
        calls += 1;
        observedBytes = buf;
        observedEncoding = encoding;
      });
      const ctx = makeContext(c.contentType, new Uint8Array(0));
      let nextCalled = false;
      await mw(ctx as never, async () => {
        nextCalled = true;
      });

      expect(calls, `${c.name} verify() call count`).toBe(1);
      expect(observedBytes?.byteLength, `${c.name} verify() byteLength`).toBe(0);
      expect(observedEncoding, `${c.name} verify() encoding`).toBe(c.expectedEncoding);
      expect(nextCalled, `${c.name} next()`).toBe(true);
      if (c.name === 'raw') {
        expect((ctx.body as Uint8Array).byteLength).toBe(0);
      } else if (c.name === 'urlencoded') {
        expect(Object.keys(ctx.body as Record<string, unknown>)).toEqual([]);
      } else {
        expect(ctx.body).toBe(c.expectedBody);
      }
    }
  });

  it('aborts request when verify() rejects on a 0-byte POST across json, urlencoded, text, and raw', async () => {
    const parsers = [
      { name: 'json', ct: 'application/json', mw: createJsonParser({ verify: () => { throw new Error('BAD_SIG'); } }).middleware },
      { name: 'urlencoded', ct: 'application/x-www-form-urlencoded', mw: createUrlEncodedParser({ verify: () => { throw new Error('BAD_SIG'); } }).middleware },
      { name: 'text', ct: 'text/plain', mw: createTextParser({ verify: () => { throw new Error('BAD_SIG'); } }).middleware },
      { name: 'raw', ct: 'application/octet-stream', mw: createRawParser({ verify: () => { throw new Error('BAD_SIG'); } }).middleware },
    ];

    for (const p of parsers) {
      const ctx = makeContext(p.ct, new Uint8Array(0));
      let nextCalled = false;
      await expect(
        p.mw(ctx as never, async () => {
          nextCalled = true;
        })
      ).rejects.toThrow('BAD_SIG');
      expect(nextCalled, `${p.name} must not call next after verify failure`).toBe(false);
    }
  });

  it('does not assign ctx.rawBody when verify() rejects across all four parsers', async () => {
    const parsers = [
      {
        name: 'json',
        ct: 'application/json',
        bytes: new TextEncoder().encode('{"verified":true}'),
        mw: createJsonParser({ rawBody: true, verify: () => { throw new Error('BAD_SIG'); } }).middleware,
      },
      {
        name: 'urlencoded',
        ct: 'application/x-www-form-urlencoded',
        bytes: new TextEncoder().encode('verified=true'),
        mw: createUrlEncodedParser({ rawBody: true, verify: () => { throw new Error('BAD_SIG'); } }).middleware,
      },
      {
        name: 'text',
        ct: 'text/plain',
        bytes: new TextEncoder().encode('verified'),
        mw: createTextParser({ rawBody: true, verify: () => { throw new Error('BAD_SIG'); } }).middleware,
      },
      {
        name: 'raw',
        ct: 'application/octet-stream',
        bytes: new TextEncoder().encode('verified'),
        mw: createRawParser({ verify: () => { throw new Error('BAD_SIG'); } }).middleware,
      },
    ];

    for (const parser of parsers) {
      const ctx = makeContext(parser.ct, parser.bytes);
      await expect(parser.mw(ctx as never, async () => {})).rejects.toThrow('BAD_SIG');
      expect(ctx.rawBody, `${parser.name} must not expose unverified rawBody`).toBeUndefined();
    }
  });

  it('isolates toRawBody() bytes from backing buffer mutations', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ minLength: 1, maxLength: 128 }), (input) => {
        const snapshot = new Uint8Array(input);
        const raw = toRawBody(input);
        expect(new Uint8Array(raw)).toEqual(snapshot);

        input[0] = (input[0]! ^ 0xff) & 0xff;
        expect(raw[0]).toBe(snapshot[0]);

        raw[0] = (raw[0]! ^ 0xaa) & 0xff;
        expect(input[0]).toBe((snapshot[0]! ^ 0xff) & 0xff);
      }),
      { seed: 20261223, numRuns: 50 }
    );
  });

  it('prevents verify() mutations of raw buffer from corrupting ctx.rawBody and parsed payloads across all 4 parsers', async () => {
    const jsonBytes = new TextEncoder().encode('{"ok":true}');
    const jsonCtx = makeContext('application/json', jsonBytes);
    await createJsonParser({
      rawBody: true,
      verify: (_ctx, buf) => {
        buf.fill(0x20);
      },
    }).middleware(jsonCtx as never, async () => {});
    expect(jsonCtx.body).toEqual({ ok: true });
    expect(new TextDecoder().decode(jsonCtx.rawBody)).toBe('{"ok":true}');

    const formBytes = new TextEncoder().encode('a=1&b=2');
    const formCtx = makeContext('application/x-www-form-urlencoded', formBytes);
    await createUrlEncodedParser({
      rawBody: true,
      verify: (_ctx, buf) => {
        buf.fill(0x20);
      },
    }).middleware(formCtx as never, async () => {});
    expect(formCtx.body).toEqual({ a: '1', b: '2' });
    expect(new TextDecoder().decode(formCtx.rawBody)).toBe('a=1&b=2');

    const textBytes = new TextEncoder().encode('hello world');
    const textCtx = makeContext('text/plain', textBytes);
    await createTextParser({
      rawBody: true,
      verify: (_ctx, buf) => {
        buf.fill(0x20);
      },
    }).middleware(textCtx as never, async () => {});
    expect(textCtx.body).toBe('hello world');
    expect(new TextDecoder().decode(textCtx.rawBody)).toBe('hello world');

    const rawBytes = new TextEncoder().encode('raw-secret');
    const rawCtx = makeContext('application/octet-stream', rawBytes);
    await createRawParser({
      verify: (_ctx, buf) => {
        buf.fill(0x20);
      },
    }).middleware(rawCtx as never, async () => {});
    expect(new TextDecoder().decode(rawCtx.body as Uint8Array)).toBe('raw-secret');
    expect(new TextDecoder().decode(rawCtx.rawBody)).toBe('raw-secret');
  });
});
