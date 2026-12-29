import type { Context } from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { bodyParser, json, text, type BodyParserContext } from '../index.js';
import { parseContentLength } from '../utils/content-type.js';
import { dispatchTestRequest } from './_test-fetch.js';

const enc = new TextEncoder();

interface StreamStats {
  pulls: number;
  enqueuedChunks: number;
  enqueuedBytes: number;
  cancels: number;
}

function trackedStream(
  chunks: readonly Uint8Array[],
  opts: { errorAtIndex?: number; delayMs?: number } = {},
): { stream: ReadableStream<Uint8Array>; stats: StreamStats } {
  const stats: StreamStats = { pulls: 0, cancels: 0, enqueuedChunks: 0, enqueuedBytes: 0 };
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      stats.pulls++;
      if (opts.delayMs !== undefined) {
        await new Promise((r) => setTimeout(r, opts.delayMs));
      }
      const i = stats.enqueuedChunks;
      if (opts.errorAtIndex !== undefined && i === opts.errorAtIndex) {
        controller.error(new Error('producer boom'));
        return;
      }
      const chunk = chunks[i];
      if (chunk !== undefined) {
        stats.enqueuedChunks++;
        stats.enqueuedBytes += chunk.byteLength;
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {
      stats.cancels++;
    },
  });
  return { stream, stats };
}

function streamRequest(url: string, stream: ReadableStream<Uint8Array>, headers: Record<string, string>): Request {
  return new Request(url, {
    method: 'POST',
    headers,
    body: stream,
    // duplex is required by undici for stream bodies; not in the DOM lib type
    duplex: 'half',
  } as RequestInit & { duplex: 'half' });
}

async function makeEchoApp(mw: ReturnType<typeof bodyParser>) {
  const state = { handlerCalls: 0 };
  const app = createApp({ router: createRouter() });
  app.use(mw);
  app.post('/echo', (ctx: { body: unknown; json(v: unknown): void }) => {
    state.handlerCalls++;
    ctx.json({ body: ctx.body ?? null });
  });
  await app.ready();
  return { app, state };
}

function errorFields(body: Record<string, unknown>): Record<string, unknown> {
  return { error: body.error, code: body.code, message: body.message, status: body.status, schema: body.schema };
}

async function errorShape(err: unknown): Promise<Record<string, unknown>> {
  try {
    await err;
  } catch (e) {
    const b = e as { name: string; status: number; code: string; message: string; expose: boolean; cause?: unknown };
    return { name: b.name, status: b.status, code: b.code, message: b.message, expose: b.expose, cause: b.cause };
  }
  throw new Error('expected rejection');
}

describe('streaming limits at the real Request boundary (app.fetch)', () => {
  it('stops a chunked oversized body at the crossing chunk and cancels the producer exactly once', async () => {
    const chunks = Array.from({ length: 10 }, () => enc.encode('x'.repeat(10)));
    const { stream, stats } = trackedStream(chunks);
    const { app, state } = await makeEchoApp(bodyParser({ json: { limit: 50 } }));

    const res = await dispatchTestRequest(app,
      streamRequest('http://localhost/echo', stream, { 'content-type': 'application/json' }),
    );

    expect(res.status).toBe(413);
    expect(errorFields((await res.json()) as Record<string, unknown>)).toEqual({
      schema: 'nextrush.error.v1',
      error: 'BodyParserError',
      code: 'ENTITY_TOO_LARGE',
      message: 'Request body too large (exceeds 50 byte limit)',
      status: 413,
    });
    expect(state.handlerCalls).toBe(0);
    expect(stats.cancels).toBe(1);
    expect(stats.enqueuedBytes).toBeGreaterThan(50);
    expect(stats.enqueuedChunks).toBeLessThan(10);
    await app.close();
  });

  it('passes a body of exactly limit bytes streamed in pieces and rejects limit+1 in both shapes of chunking', async () => {
    const payload = JSON.stringify({ d: 'x'.repeat(20) });
    const payloadBytes = enc.encode(payload);
    expect(payloadBytes.byteLength).toBe(28);
    const whole = [payloadBytes];
    const pieces = [payloadBytes.subarray(0, 3), payloadBytes.subarray(3, 17), payloadBytes.subarray(17)];

    for (const chunks of [whole, pieces]) {
      const { stream } = trackedStream(chunks);
      const { app } = await makeEchoApp(bodyParser({ json: { limit: 28 } }));
      const ok = await dispatchTestRequest(app,
        streamRequest('http://localhost/echo', stream, { 'content-type': 'application/json' }),
      );
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ body: { d: 'x'.repeat(20) } });
      await app.close();
    }

    for (const chunks of [whole, pieces]) {
      const { stream } = trackedStream(chunks);
      const { app, state } = await makeEchoApp(bodyParser({ json: { limit: 27 } }));
      const over = await dispatchTestRequest(app,
        streamRequest('http://localhost/echo', stream, { 'content-type': 'application/json' }),
      );
      expect(over.status).toBe(413);
      expect(errorFields((await over.json()) as Record<string, unknown>)).toEqual({
        schema: 'nextrush.error.v1',
        error: 'BodyParserError',
        code: 'ENTITY_TOO_LARGE',
        message: 'Request body too large (exceeds 27 byte limit)',
        status: 413,
      });
      expect(state.handlerCalls).toBe(0);
      await app.close();
    }
  });

  it('rejects a misleading Content-Length over the wire with the exact streaming 413 and never runs the handler', async () => {
    const body = enc.encode(JSON.stringify({ d: 'x'.repeat(90) }));
    const { stream } = trackedStream([body.subarray(0, 50), body.subarray(50)]);
    const { app, state } = await makeEchoApp(bodyParser({ json: { limit: 50 } }));

    const res = await dispatchTestRequest(app,
      streamRequest('http://localhost/echo', stream, {
        'content-type': 'application/json',
        'content-length': '5',
      }),
    );

    expect(res.status).toBe(413);
    expect(errorFields((await res.json()) as Record<string, unknown>)).toEqual({
      schema: 'nextrush.error.v1',
      error: 'BodyParserError',
      code: 'ENTITY_TOO_LARGE',
      message: 'Request body too large (exceeds 50 byte limit)',
      status: 413,
    });
    expect(state.handlerCalls).toBe(0);
    await app.close();
  });

  it('reports an honest oversized Content-Length with the exact received/limit message before parsing', async () => {
    const { app, state } = await makeEchoApp(bodyParser({ json: { limit: 100 } }));
    const res = await dispatchTestRequest(app,
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': '999999' },
        body: '{"a":1}',
      }),
    );
    expect(res.status).toBe(413);
    expect(errorFields((await res.json()) as Record<string, unknown>)).toEqual({
      schema: 'nextrush.error.v1',
      error: 'BodyParserError',
      code: 'ENTITY_TOO_LARGE',
      message: 'Request body too large (999999 bytes exceeds 100 byte limit)',
      status: 413,
    });
    expect(state.handlerCalls).toBe(0);
    await app.close();
  });

  it('maps a producer error mid-stream to the exact 400 BODY_READ_ERROR with the cause preserved', async () => {
    const { stream, stats } = trackedStream([enc.encode('{"a":'), enc.encode('1')], { errorAtIndex: 2 });
    const { app, state } = await makeEchoApp(bodyParser());

    const res = await dispatchTestRequest(app,
      streamRequest('http://localhost/echo', stream, { 'content-type': 'application/json' }),
    );

    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(errorFields(body)).toEqual({
      schema: 'nextrush.error.v1',
      error: 'BodyParserError',
      code: 'BODY_READ_ERROR',
      message: 'Error reading request body',
      status: 400,
    });
    const causeChain = body.causeChain as { message: string; relation: string }[];
    expect(causeChain).toHaveLength(1);
    expect(causeChain[0]).toEqual({ message: 'producer boom', relation: 'root' });
    expect(state.handlerCalls).toBe(0);
    expect(stats.cancels).toBe(0);
    await app.close();
  });

  it('maps premature stream termination (partial JSON, clean close) to the exact 400 INVALID_JSON', async () => {
    const { stream } = trackedStream([enc.encode('{"a":')]);
    const { app, state } = await makeEchoApp(bodyParser());

    const res = await dispatchTestRequest(app,
      streamRequest('http://localhost/echo', stream, { 'content-type': 'application/json' }),
    );

    expect(res.status).toBe(400);
    expect(errorFields((await res.json()) as Record<string, unknown>)).toEqual({
      schema: 'nextrush.error.v1',
      error: 'BodyParserError',
      code: 'INVALID_JSON',
      message: 'Invalid JSON',
      status: 400,
    });
    expect(state.handlerCalls).toBe(0);
    await app.close();
  });

  it('completes a slow producer streamed in delayed pieces with the exact parsed body', async () => {
    const { stream } = trackedStream([enc.encode('{"a":'), enc.encode('4'), enc.encode('2}')], { delayMs: 5 });
    const { app } = await makeEchoApp(bodyParser());

    const res = await dispatchTestRequest(app,
      streamRequest('http://localhost/echo', stream, { 'content-type': 'application/json' }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ body: { a: 42 } });
    await app.close();
  });

  it('rejects gzip, deflate and br content-encodings over the wire with the exact 415 and no handler run', async () => {
    for (const coding of ['gzip', 'deflate', 'br']) {
      const { stream } = trackedStream([enc.encode('{"a":1}')]);
      const { app, state } = await makeEchoApp(bodyParser());
      const res = await dispatchTestRequest(app,
        streamRequest('http://localhost/echo', stream, {
          'content-type': 'application/json',
          'content-encoding': coding,
        }),
      );
      expect(res.status).toBe(415);
      expect(errorFields((await res.json()) as Record<string, unknown>)).toEqual({
        schema: 'nextrush.error.v1',
        error: 'BodyParserError',
        code: 'UNSUPPORTED_CONTENT_ENCODING',
        message: `Unsupported content encoding: "${coding}". Only "identity" is supported for request bodies.`,
        status: 415,
      });
      expect(state.handlerCalls).toBe(0);
      await app.close();
    }
  });

  it('serves two chained eager parsers and a handler bodySource replay with exact bytes (single consumption)', async () => {
    const seen: string[] = [];
    const app = createApp({ router: createRouter() });
    app.use(json());
    app.use(bodyParser());
    app.post('/echo', async (ctx: { body: unknown; bodySource: { text(): Promise<string> }; json(v: unknown): void }) => {
      seen.push(await ctx.bodySource.text());
      ctx.json({ body: ctx.body ?? null });
    });
    await app.ready();

    const res = await dispatchTestRequest(app,
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"a":1}',
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ body: { a: 1 } });
    expect(seen).toEqual(['{"a":1}']);
    await app.close();
  });
});

describe('streaming properties against independent oracles (seeded)', () => {
  it('chunk-split invariance: any split of the same bytes parses to the JSON.parse oracle', async () => {
    const { app } = await makeEchoApp(bodyParser());
    const capped = fc.jsonValue({ maxDepth: 4 }).filter((value) => {
      const serialized = JSON.stringify(value) as string | undefined;
      if (serialized === undefined || serialized.length < 2 || serialized.length > 256) return false;
      if (
        serialized.includes('__proto__') ||
        serialized.includes('"constructor"') ||
        serialized.includes('"prototype"')
      ) {
        return false;
      }
      const parsed: unknown = JSON.parse(serialized);
      if (
        (typeof parsed !== 'object' || parsed === null) &&
        (typeof value !== 'object' || value === null)
      ) {
        return false;
      }
      return JSON.stringify(parsed) === serialized;
    });

    await fc.assert(
      fc.property(
        capped,
        fc.array(fc.nat({ max: 64 }), { maxLength: 8 }),
        async (value, cuts) => {
          const serialized = JSON.stringify(value) as string;
          const bytes = enc.encode(serialized);
          const points = [...new Set(cuts.map((c) => c % (bytes.byteLength + 1)))].sort((a, b) => a - b);
          const chunks: Uint8Array[] = [];
          let prev = 0;
          for (const p of points) {
            if (p > prev) chunks.push(bytes.subarray(prev, p));
            prev = Math.max(prev, p);
          }
          if (prev < bytes.byteLength) chunks.push(bytes.subarray(prev));
          const { stream } = trackedStream(chunks.length > 0 ? chunks : [bytes]);

          const res = await dispatchTestRequest(app,
            streamRequest('http://localhost/echo', stream, { 'content-type': 'application/json' }),
          );
          expect(res.status).toBe(200);
          expect(await res.json()).toEqual({ body: JSON.parse(serialized) });
        },
      ),
      { seed: 20261214, numRuns: 25 },
    );
    await app.close();
  });

  it('streaming limit oracle: pass iff byte length <= limit, else the exact 413', async () => {

    await fc.assert(
      fc.property(
        fc.nat({ max: 300 }),
        fc.nat({ max: 300 }),
        fc.nat({ max: 3 }),
        async (len, limit, splitCount) => {
          const bodyText = 'x'.repeat(len);
          const bytes = enc.encode(bodyText);
          const chunks: Uint8Array[] = [];
          let prev = 0;
          for (let i = 1; i <= splitCount; i++) {
            const at = Math.floor((bytes.byteLength * i) / (splitCount + 1));
            if (at > prev) chunks.push(bytes.subarray(prev, at));
            prev = Math.max(prev, at);
          }
          if (prev < bytes.byteLength) chunks.push(bytes.subarray(prev));
          const { stream } = trackedStream(chunks.length > 0 ? chunks : [bytes]);
          const { app } = await makeEchoApp(text({ limit }) as unknown as ReturnType<typeof bodyParser>);

          const res = await dispatchTestRequest(app,
            streamRequest('http://localhost/echo', stream, { 'content-type': 'text/plain' }),
          );
          if (len <= limit) {
            expect(res.status).toBe(200);
            expect(await res.json()).toEqual({ body: bodyText });
          } else {
            expect(res.status).toBe(413);
            const fields = errorFields((await res.json()) as Record<string, unknown>);
            expect(fields.code).toBe('ENTITY_TOO_LARGE');
            expect(fields.status).toBe(413);
            expect(fields.message).toBe(`Request body too large (exceeds ${limit} byte limit)`);
          }
          await app.close();
        },
      ),
      { seed: 20261214, numRuns: 30 },
    );
  });

  it('parseContentLength matches an independent regex/safe-integer oracle on arbitrary strings', async () => {
    const oracle = (s: string): number | undefined => {
      if (!/^[0-9]+$/.test(s)) return undefined;
      const n = Number(s);
      return Number.isSafeInteger(n) ? n : undefined;
    };
    await fc.assert(
      fc.property(fc.string({ maxLength: 25 }), (s) => {
        expect(parseContentLength(s)).toBe(oracle(s));
      }),
      { seed: 20261214, numRuns: 300 },
    );
    for (const smuggled of ['12a', ' 12', '12 ', '+12', '1e3', '0x10', '-5', '', '99999999999999999999999']) {
      expect(parseContentLength(smuggled)).toBeUndefined();
    }
    expect(parseContentLength('00042')).toBe(42);
    expect(parseContentLength(undefined)).toBeUndefined();
  });
});

describe('body-parser boundary with a counting BodySource (package-owned contract)', () => {
  interface CountingSource {
    contentLength: number | undefined;
    contentType: string;
    consumed: boolean;
    calls: { buffer: number; text: number; mapped: number; proven: number; bufferLimit: number | undefined };
    buffer(limit?: number): Promise<Uint8Array>;
    text(): Promise<string>;
    json<T>(): Promise<T>;
    readTextMappedWithin?: unknown;
    readTextIfProvenWithin?: unknown;
  }

  function countingSource(bytes: Uint8Array, contentLength: number | undefined): CountingSource {
    const calls = { buffer: 0, text: 0, mapped: 0, proven: 0, bufferLimit: undefined as number | undefined };
    return {
      contentLength,
      contentType: 'application/json',
      consumed: false,
      calls,
      async buffer(limit?: number) {
        calls.buffer++;
        calls.bufferLimit = limit;
        return bytes;
      },
      async text() {
        calls.text++;
        return new TextDecoder().decode(bytes);
      },
      async json<T>() {
        return JSON.parse(new TextDecoder().decode(bytes)) as T;
      },
    };
  }

  function ctxWith(source: CountingSource, extraHeaders: Record<string, string> = {}): Context {
    return {
      method: 'POST',
      path: '/echo',
      headers: { 'content-type': 'application/json', ...extraHeaders },
      bodySource: source as unknown as NonNullable<BodyParserContext['bodySource']>,
    } as unknown as Context;
  }

  it('honest oversized Content-Length rejects before any read (zero source calls)', async () => {
    const source = countingSource(enc.encode('{}'), 999999);
    const next = vi.fn(async () => undefined);

    const shape = await errorShape(json({ limit: 100 })(ctxWith(source), next));

    expect(shape).toEqual({
      name: 'BodyParserError',
      status: 413,
      code: 'ENTITY_TOO_LARGE',
      message: 'Request body too large (999999 bytes exceeds 100 byte limit)',
      expose: true,
      cause: undefined,
    });
    expect(source.calls).toEqual({ buffer: 0, text: 0, mapped: 0, proven: 0, bufferLimit: undefined });
    expect(next).not.toHaveBeenCalled();
  });

  it('misleading small Content-Length with an oversized returned buffer still rejects with the exact streaming 413', async () => {
    const source = countingSource(enc.encode('x'.repeat(100)), 5);
    const next = vi.fn(async () => undefined);

    const shape = await errorShape(json({ limit: 10 })(ctxWith(source, { 'content-length': '5' }), next));

    expect(shape).toEqual({
      name: 'BodyParserError',
      status: 413,
      code: 'ENTITY_TOO_LARGE',
      message: 'Request body too large (exceeds 10 byte limit)',
      expose: true,
      cause: undefined,
    });
    expect(source.calls.buffer).toBe(1);
    expect(source.calls.bufferLimit).toBe(10);
    expect(next).not.toHaveBeenCalled();
  });

  it('maps an externally consumed body to the exact 400 BODY_READ_ERROR on the second read', async () => {
    const source = {
      contentLength: 7,
      contentType: 'application/json',
      consumed: true,
      async text() {
        return '{"a":1}';
      },
      async buffer() {
        const e = new Error('Body has already been consumed');
        e.name = 'BodyConsumedError';
        throw e;
      },
      async json<T>() {
        return { a: 1 } as T;
      },
    } as unknown as CountingSource;
    const next = vi.fn(async () => undefined);

    const shape = await errorShape(json()(ctxWith(source), next));

    expect(shape).toEqual({
      name: 'BodyParserError',
      status: 400,
      code: 'BODY_READ_ERROR',
      message: 'Error reading request body',
      expose: true,
      cause: 'Body has already been consumed',
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects every non-identity content-encoding before any read and accepts identity/empty', async () => {
    for (const coding of ['gzip', 'deflate', 'br', 'GZIP', 'gzip, deflate']) {
      const source = countingSource(enc.encode('{"a":1}'), 7);
      const next = vi.fn(async () => undefined);
      const shape = await errorShape(
        json()(ctxWith(source, { 'content-encoding': coding }), next),
      );
      expect(shape).toEqual({
        name: 'BodyParserError',
        status: 415,
        code: 'UNSUPPORTED_CONTENT_ENCODING',
        message: `Unsupported content encoding: "${coding}". Only "identity" is supported for request bodies.`,
        expose: true,
        cause: undefined,
      });
      expect(source.calls).toEqual({ buffer: 0, text: 0, mapped: 0, proven: 0, bufferLimit: undefined });
      expect(next).not.toHaveBeenCalled();
    }

    for (const coding of ['identity', '']) {
      const source = countingSource(enc.encode('{"a":1}'), 7);
      const ctx = ctxWith(source, { 'content-encoding': coding });
      await json()(ctx, vi.fn(async () => undefined));
      expect(ctx.body).toEqual({ a: 1 });
      expect(source.calls.buffer).toBe(1);
    }
  });

});
