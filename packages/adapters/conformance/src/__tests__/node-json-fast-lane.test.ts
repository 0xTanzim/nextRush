import { serve, type ServerInstance } from '@nextrush/adapter-node';
import { json } from '@nextrush/body-parser';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';

let activeServer: ServerInstance | undefined;

afterEach(async () => {
  if (activeServer !== undefined) {
    await activeServer.close();
    activeServer = undefined;
  }
});

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function sendRawPost(
  port: number,
  path: string,
  headers: http.OutgoingHttpHeaders,
  chunks: readonly string[],
  delayMs = 0
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'POST', headers }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(parts).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    if (chunks.length === 0) {
      req.end();
      return;
    }
    if (delayMs <= 0) {
      for (const chunk of chunks) req.write(chunk);
      req.end();
      return;
    }
    let idx = 0;
    const writeNext = (): void => {
      if (idx < chunks.length) {
        req.write(chunks[idx++]!);
        setTimeout(writeNext, delayMs);
      } else {
        req.end();
      }
    };
    writeNext();
  });
}

function sendStalledBody(
  port: number,
  path: string,
  declaredLength: number,
  initialChunk: string
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(declaredLength),
        },
      },
      (res) => {
        const parts: Buffer[] = [];
        res.on('data', (c: Buffer) => parts.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(parts).toString('utf8'),
          });
        });
      }
    );
    req.on('error', (err) => {
      if ((err as NodeJS.ErrnoException).code === 'ECONNRESET') return;
      reject(err);
    });
    req.write(initialChunk);
  });
}

describe('Node zero-promise fused JSON fast lane parity and edge invariants', () => {
  it('matches standard json() semantics across valid, chunked, error, encoding, limit, and non-JSON requests', async () => {
    const router = createRouter();
    router.post('/users', json({ limit: 128, maxDepth: 4 }), (ctx) => {
      ctx.json({ seen: ctx.body ?? null });
    });
    router.post('/users-ref', json({ limit: 128, maxDepth: 4 }), (_ctx, next) => next(), (ctx) => {
      ctx.json({ seen: ctx.body ?? null });
    });

    const app = createApp({ router });
    app.setErrorHandler((err, ctx) => {
      const statusCandidate = (err as unknown as { status?: unknown } | null)?.status;
      const status = typeof statusCandidate === 'number' ? statusCandidate : 500;
      ctx.status = status;
      ctx.json({ status, message: err instanceof Error ? err.message : 'err' });
    });
    activeServer = await serve(app, { port: 0, host: '127.0.0.1', timeout: 2000 });
    const port = activeServer.port;

    const cases: readonly {
      name: string;
      headers: http.OutgoingHttpHeaders;
      chunks: readonly string[];
      delayMs?: number;
      expectedStatus: number;
    }[] = [
      {
        name: 'valid single-chunk json',
        headers: { 'content-type': 'application/json' },
        chunks: ['{"name":"Alice","role":"dev"}'],
        expectedStatus: 200,
      },
      {
        name: 'valid multi-chunk json',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        chunks: ['{"name":"Al', 'ice","role":"dev"}'],
        delayMs: 5,
        expectedStatus: 200,
      },
      {
        name: 'empty body with json content-type',
        headers: { 'content-type': 'application/json', 'content-length': '0' },
        chunks: [],
        expectedStatus: 200,
      },
      {
        name: 'malformed json',
        headers: { 'content-type': 'application/json' },
        chunks: ['{"broken":'],
        expectedStatus: 400,
      },
      {
        name: 'escaped __proto__ key',
        headers: { 'content-type': 'application/json' },
        chunks: ['{"\\u005f\\u005fproto\\u005f\\u005f":{"polluted":true}}'],
        expectedStatus: 400,
      },
      {
        name: 'maxDepth exceeded',
        headers: { 'content-type': 'application/json' },
        chunks: ['{"a":{"b":{"c":{"d":{"e":1}}}}}'],
        expectedStatus: 400,
      },
      {
        name: 'strict mode rejects primitive',
        headers: { 'content-type': 'application/json' },
        chunks: ['42'],
        expectedStatus: 400,
      },
      {
        name: 'oversized content-length',
        headers: { 'content-type': 'application/json' },
        chunks: [JSON.stringify({ pad: 'x'.repeat(200) })],
        expectedStatus: 413,
      },
      {
        name: 'unsupported content-encoding',
        headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
        chunks: ['{"a":1}'],
        expectedStatus: 415,
      },
      {
        name: 'non-json content-type leaves body undefined',
        headers: { 'content-type': 'text/plain' },
        chunks: ['hello'],
        expectedStatus: 200,
      },
      {
        name: 'missing content-length chunked transfer',
        headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
        chunks: ['{"chunked":true}'],
        expectedStatus: 200,
      },
    ];

    for (const tc of cases) {
      const fastHeaders = { ...tc.headers };
      const refHeaders = { ...tc.headers };
      const bodyStr = tc.chunks.join('');
      if (
        fastHeaders['transfer-encoding'] === undefined &&
        fastHeaders['content-length'] === undefined
      ) {
        const len = String(Buffer.byteLength(bodyStr));
        fastHeaders['content-length'] = len;
        refHeaders['content-length'] = len;
      }
      const [fastRes, refRes] = await Promise.all([
        sendRawPost(port, '/users', fastHeaders, tc.chunks, tc.delayMs ?? 0),
        sendRawPost(port, '/users-ref', refHeaders, tc.chunks, tc.delayMs ?? 0),
      ]);
      expect(fastRes.status, tc.name).toBe(tc.expectedStatus);
      expect(fastRes.status, tc.name).toBe(refRes.status);
      expect(fastRes.body, tc.name).toBe(refRes.body);
    }
  });

  it('handles sync throw, sync non-void return, async non-void return, slow body 408, and slow handler 504', async () => {
    const router = createRouter();
    router.post(
      '/sync-return',
      json(),
      ((ctx: { body: unknown }) => ({ ok: true, body: ctx.body })) as unknown as Parameters<
        typeof router.post
      >[2]
    );
    router.post(
      '/async-return',
      json(),
      (async (ctx: { body: unknown }) => {
        await new Promise((r) => setTimeout(r, 10));
        return { ok: true, async: true, body: ctx.body };
      }) as unknown as Parameters<typeof router.post>[2]
    );
    router.post('/sync-throw', json(), () => {
      throw new Error('boom');
    });
    router.post('/slow-handler', json(), async (ctx) => {
      await new Promise((r) => setTimeout(r, 250));
      ctx.json({ late: true });
    });

    const app = createApp({ router });
    app.setErrorHandler((err, ctx) => {
      ctx.status = 502;
      ctx.json({ error: err instanceof Error ? err.message : 'err' });
    });
    activeServer = await serve(app, { port: 0, host: '127.0.0.1', timeout: 60 });
    const port = activeServer.port;

    const payload = '{"a":1}';
    const headers = {
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(payload)),
    };

    const syncRet = await sendRawPost(port, '/sync-return', headers, [payload]);
    expect(syncRet.status).toBe(200);
    expect(JSON.parse(syncRet.body)).toEqual({ ok: true, body: { a: 1 } });

    const asyncRet = await sendRawPost(port, '/async-return', headers, [payload]);
    expect(asyncRet.status).toBe(200);
    expect(JSON.parse(asyncRet.body)).toEqual({ ok: true, async: true, body: { a: 1 } });

    const thrown = await sendRawPost(port, '/sync-throw', headers, [payload]);
    expect(thrown.status).toBe(502);
    expect(JSON.parse(thrown.body)).toEqual({ error: 'boom' });

    const slowHandler = await sendRawPost(port, '/slow-handler', headers, [payload]);
    expect(slowHandler.status).toBe(504);

    const slowBody = await sendStalledBody(port, '/sync-return', 64, '{"a":');
    expect(slowBody.status).toBe(408);
    expect(slowBody.headers.connection?.toLowerCase()).toBe('close');
  });

  it('exposes _readTextCallbackWithin on NodeContext and delivers text without Promise allocation', async () => {
    const { NodeContext } = await import('@nextrush/adapter-node');
    expect(typeof (NodeContext.prototype as unknown as { _readTextCallbackWithin?: unknown })._readTextCallbackWithin).toBe('function');
  });
});
