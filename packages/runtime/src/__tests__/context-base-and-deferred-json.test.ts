import { describe, expect, it } from 'vitest';
import { OUTGOING_RESPONSE } from '@nextrush/http-codec/symbols';
import { TRY_SKIP_UNCOMPRESSED } from '@nextrush/stage-meta';
import type { HttpMethod } from '@nextrush/types';
import * as core from '../core';
import { SlimWebContext } from '../web-context-base';

class CandidateCTestContext extends SlimWebContext {
  constructor(request: Request, runtime: 'bun' | 'node' | 'deno' | 'edge' = 'bun') {
    super(request, '127.0.0.1', runtime);
  }
}

function makeCtx(
  url = 'http://localhost/test',
  method: HttpMethod = 'GET',
  runtime: 'bun' | 'node' | 'deno' | 'edge' = 'bun'
): CandidateCTestContext {
  return new CandidateCTestContext(new Request(url, { method }), runtime);
}

describe('AbstractContextBase shared portable base', () => {
  it('is exported from @nextrush/runtime/core and inherited by SlimWebContext', () => {
    const AbstractContextBase = (core as Record<string, unknown>).AbstractContextBase;
    expect(typeof AbstractContextBase).toBe('function');
    const ctx = makeCtx();
    expect(ctx).toBeInstanceOf(AbstractContextBase as new (...args: never[]) => unknown);
  });
});

describe('SlimWebContext lazy ResponseState with eager serializeJson fast lane', () => {
  it('does not allocate ResponseState for bare json(), send(string), or html() responses', async () => {
    const jsonCtx = makeCtx();
    jsonCtx.json({ ok: true, id: 7 });
    expect((jsonCtx as unknown as { _res?: unknown })._res).toBeUndefined();
    expect(jsonCtx.responded).toBe(true);
    const jsonRes = jsonCtx.getResponse();
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toBe('application/json');
    expect(await jsonRes.json()).toEqual({ ok: true, id: 7 });

    const textCtx = makeCtx();
    textCtx.send('hello');
    expect((textCtx as unknown as { _res?: unknown })._res).toBeUndefined();
    const textRes = textCtx.getResponse();
    expect(textRes.status).toBe(200);
    expect(textRes.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
    expect(await textRes.text()).toBe('hello');

    const htmlCtx = makeCtx();
    htmlCtx.html('<p>ok</p>');
    expect((htmlCtx as unknown as { _res?: unknown })._res).toBeUndefined();
    const htmlRes = htmlCtx.getResponse();
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await htmlRes.text()).toBe('<p>ok</p>');
  });

  it('never clones or caches Responses across consecutive identical JSON payloads on any runtime', async () => {
    const originalClone = Response.prototype.clone;
    let cloneCalls = 0;
    Response.prototype.clone = function (this: Response) {
      cloneCalls += 1;
      return originalClone.call(this);
    };
    try {
      for (const runtime of ['bun', 'node', 'edge', 'deno'] as const) {
        cloneCalls = 0;
        const payload = { ok: true, runtime };
        const responses: Response[] = [];
        for (let i = 0; i < 4; i++) {
          const ctx = makeCtx('http://localhost/same', 'GET', runtime);
          ctx.json(payload);
          responses.push(ctx.getResponse());
        }
        expect(cloneCalls, `runtime=${runtime}`).toBe(0);
        for (const res of responses) {
          expect(await res.json()).toEqual(payload);
        }
      }
    } finally {
      Response.prototype.clone = originalClone;
    }
  });

  it('throws synchronously inside ctx.json() for undefined, function, symbol, BigInt, circular, and toJSON returning undefined without committing', () => {
    for (const bad of [undefined, () => undefined, Symbol('s')] as const) {
      const ctx = makeCtx();
      expect(() => ctx.json(bad)).toThrow(TypeError);
      expect(ctx.responded).toBe(false);
    }

    const bigintCtx = makeCtx();
    expect(() => bigintCtx.json({ n: 1n })).toThrow('Cannot serialize BigInt as JSON');
    expect(bigintCtx.responded).toBe(false);

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const circCtx = makeCtx();
    expect(() => circCtx.json(circular)).toThrow('Cannot serialize circular JSON structure');
    expect(circCtx.responded).toBe(false);

    const undefToJsonCtx = makeCtx();
    expect(() => undefToJsonCtx.json({ toJSON: () => undefined })).toThrow(TypeError);
    expect(undefToJsonCtx.responded).toBe(false);
  });

  it('preserves an immutable JSON snapshot when the payload object is mutated after ctx.json()', async () => {
    const payload = { a: 'initial' };
    const ctx = makeCtx();
    ctx.json(payload);
    payload.a = 'mutated';
    ctx.set('x-after', '1');
    const res = ctx.getResponse();
    expect(res.headers.get('x-after')).toBe('1');
    expect(await res.json()).toEqual({ a: 'initial' });
  });

  it('preserves exact JSON output for custom toJSON, null, primitives, and non-200 status codes', async () => {
    const cases: { value: unknown; status?: number; expectedText: string; expectedStatus: number }[] = [
      { value: null, expectedText: 'null', expectedStatus: 200 },
      { value: 0, expectedText: '0', expectedStatus: 200 },
      { value: '', expectedText: '""', expectedStatus: 200 },
      { value: false, expectedText: 'false', expectedStatus: 200 },
      {
        value: { toJSON: () => ({ transformed: 42 }) },
        status: 201,
        expectedText: '{"transformed":42}',
        expectedStatus: 201,
      },
      { value: { error: 'bad' }, status: 400, expectedText: '{"error":"bad"}', expectedStatus: 400 },
    ];

    for (const c of cases) {
      const ctx = makeCtx();
      ctx.json(c.value, c.status);
      const res = ctx.getResponse();
      expect(res.status).toBe(c.expectedStatus);
      expect(res.headers.get('content-type')).toBe('application/json');
      expect(await res.text()).toBe(c.expectedText);
    }
  });

  it('handles ctx.set and ctx.status called before or after ctx.json', async () => {
    const beforeCtx = makeCtx();
    beforeCtx.status = 201;
    beforeCtx.set('x-order', 'before');
    beforeCtx.json({ a: 1 });
    const beforeRes = beforeCtx.getResponse();
    expect(beforeRes.status).toBe(201);
    expect(beforeRes.headers.get('x-order')).toBe('before');
    expect(beforeRes.headers.get('content-type')).toBe('application/json');
    expect(await beforeRes.json()).toEqual({ a: 1 });

    const afterCtx = makeCtx();
    afterCtx.json({ a: 2 });
    afterCtx.set('x-order', 'after');
    afterCtx.status = 202;
    const afterRes = afterCtx.getResponse();
    expect(afterRes.status).toBe(202);
    expect(afterRes.headers.get('x-order')).toBe('after');
    expect(afterRes.headers.get('content-type')).toBe('application/json');
    expect(await afterRes.json()).toEqual({ a: 2 });

    const overrideCtCtx = makeCtx();
    overrideCtCtx.json({ a: 3 });
    overrideCtCtx.set('content-type', 'application/vnd.api+json');
    const overrideCtRes = overrideCtCtx.getResponse();
    expect(overrideCtRes.headers.get('content-type')).toBe('application/vnd.api+json');
    expect(await overrideCtRes.json()).toEqual({ a: 3 });
  });

  it('handles HEAD requests with null body and exact UTF-8 Content-Length, and bodyless 204/304', async () => {
    const headCtx = makeCtx('http://localhost/head', 'HEAD');
    headCtx.json({ msg: 'héllo' });
    const headRes = headCtx.getResponse();
    expect(headRes.status).toBe(200);
    expect(headRes.body).toBeNull();
    expect(headRes.headers.get('content-type')).toBe('application/json');
    expect(headRes.headers.get('content-length')).toBe(String(Buffer.byteLength('{"msg":"héllo"}', 'utf8')));

    for (const status of [204, 304] as const) {
      const ctx = makeCtx();
      ctx.status = status;
      ctx.json({ ignored: true });
      const res = ctx.getResponse();
      expect(res.status).toBe(status);
      expect(res.body).toBeNull();
      expect(await res.text()).toBe('');
    }
  });

  it('supports TRY_SKIP_UNCOMPRESSED on small eager JSON and exposes serialized body via OUTGOING_RESPONSE', async () => {
    const smallCtx = makeCtx();
    smallCtx.json({ ok: true });
    expect(smallCtx[TRY_SKIP_UNCOMPRESSED](512)).toBe(true);
    expect((smallCtx as unknown as { _res?: unknown })._res).toBeUndefined();

    const largeCtx = makeCtx();
    largeCtx.json({ message: 'x'.repeat(2048) });
    expect(largeCtx[TRY_SKIP_UNCOMPRESSED](512)).toBe(false);

    const record = largeCtx[OUTGOING_RESPONSE];
    expect(record.getHeader('content-type')).toBe('application/json');
    expect(typeof record.body).toBe('string');
    expect(JSON.parse(record.body as string)).toEqual({ message: 'x'.repeat(2048) });

    const res = largeCtx.getResponse();
    expect(await res.json()).toEqual({ message: 'x'.repeat(2048) });
  });

  it('emits bare JSON via new Response with staticKindInit rather than Response.json', async () => {
    const originalResponseJson = Response.json;
    let responseJsonCalls = 0;
    Response.json = function (...args: Parameters<typeof Response.json>) {
      responseJsonCalls += 1;
      return originalResponseJson.apply(this, args);
    };
    try {
      const ctx = makeCtx();
      ctx.json({ ok: true });
      const res = ctx.getResponse();
      expect(responseJsonCalls).toBe(0);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/json');
      expect(await res.json()).toEqual({ ok: true });
    } finally {
      Response.json = originalResponseJson;
    }
  });
});
