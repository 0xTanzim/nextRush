/**
 * @nextrush/adapter-node — Wave 3 HTTP framing, APM writeHead isolation, F-05 drain,
 * readonly method invariant, and single-hop NodeBodySource contract.
 */

import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createServer, request as httpRequest, type OutgoingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { createHandler, serve, type ServerInstance } from '../adapter';
import { NodeBodySource } from '../body-source';

let instance: ServerInstance | undefined;

afterEach(async () => {
  await instance?.close();
  instance = undefined;
});

function rawHttpGet(
  port: number,
  method: string,
  path: string
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers as Record<string, string | string[] | undefined>,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('Wave 3 Node adapter hardening and fast paths', () => {
  it('omits Content-Length and entity Content-Type on HTTP 204 and 304 while preserving HEAD 200 Content-Length', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/204-json', (ctx) => {
      ctx.status = 204;
      ctx.json({ hidden: true });
    });
    app.get('/204-num', (ctx) => ctx.json({ hidden: true }, 204));
    app.get('/204-empty', (ctx) => {
      ctx.status = 204;
    });
    app.get('/204-custom-hdr', (ctx) => {
      ctx.json({ hidden: true }, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    });
    app.get('/304-send', (ctx) => {
      ctx.status = 304;
      ctx.send('ignored');
    });
    app.get('/head-target', (ctx) => ctx.json({ hello: 'world' }));

    instance = await serve(app, { port: 0 });

    for (const p of ['/204-json', '/204-num', '/204-empty']) {
      const res = await rawHttpGet(instance.port, 'GET', p);
      expect(res.status).toBe(204);
      expect(res.body).toBe('');
      expect(res.headers['content-length']).toBeUndefined();
      expect(res.headers['content-type']).toBeUndefined();
    }

    const customHdr = await rawHttpGet(instance.port, 'GET', '/204-custom-hdr');
    expect(customHdr.status).toBe(204);
    expect(customHdr.headers['cache-control']).toBe('no-store');
    expect(customHdr.headers['content-length']).toBeUndefined();

    const notMod = await rawHttpGet(instance.port, 'GET', '/304-send');
    expect(notMod.status).toBe(304);
    expect(notMod.body).toBe('');
    expect(notMod.headers['content-length']).toBeUndefined();

    const getRes = await rawHttpGet(instance.port, 'GET', '/head-target');
    const headRes = await rawHttpGet(instance.port, 'HEAD', '/head-target');
    expect(headRes.status).toBe(200);
    expect(headRes.body).toBe('');
    expect(headRes.headers['content-type']).toBe('application/json');
    expect(headRes.headers['content-length']).toBe(getRes.headers['content-length']);
  });

  it('isolates SHARED_JSON_HEAD when an external APM hook wraps res.writeHead', async () => {
    const app = createApp();
    app.use((ctx) => {
      if (ctx.path === '/short') ctx.json({ ok: 1 });
      else ctx.json({ payload: 'longer-response-body-for-apm' });
    });

    const capturedHeads: OutgoingHttpHeaders[] = [];
    const baseHandler = createHandler(app);
    const server = createServer((req, res) => {
      const origWriteHead = res.writeHead.bind(res);
      (res as { writeHead: typeof res.writeHead }).writeHead = ((
        status: number,
        headers?: OutgoingHttpHeaders
      ) => {
        if (headers !== undefined && typeof headers === 'object') {
          capturedHeads.push(headers);
        }
        return origWriteHead(status, headers);
      }) as typeof res.writeHead;
      baseHandler(req, res);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      await rawHttpGet(port, 'GET', '/short');
      await rawHttpGet(port, 'GET', '/long');

      expect(capturedHeads).toHaveLength(2);
      expect(capturedHeads[0]).not.toBe(capturedHeads[1]);
      expect(capturedHeads[0]!['Content-Length']).toBe(String('{"ok":1}'.length));
      expect(capturedHeads[1]!['Content-Length']).toBe(
        String('{"payload":"longer-response-body-for-apm"}'.length)
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('F-05: injects Connection: close via drainAwareWriteHead even on raw res.end() during drain', async () => {
    const app = createApp();
    let releaseHandler!: () => void;
    const handlerEntered = new Promise<void>((resolve) => {
      app.use(async (ctx) => {
        resolve();
        await new Promise<void>((done) => {
          releaseHandler = done;
        });
        ctx.raw.res.statusCode = 200;
        ctx.raw.res.end('raw-ok');
      });
    });

    instance = await serve(app, { port: 0, gracefulShutdown: true });
    const reqPromise = rawHttpGet(instance.port, 'GET', '/');
    await handlerEntered;

    const closePromise = instance.close();
    releaseHandler();

    const [res] = await Promise.all([reqPromise, closePromise]);
    instance = undefined;
    expect(res.status).toBe(200);
    expect(res.body).toBe('raw-ok');
    expect(res.headers.connection).toBe('close');
  });

  it('enforces readonly ctx.method in strict mode', async () => {
    const app = createApp();
    let mutationThrew = false;
    app.use((ctx) => {
      try {
        (ctx as { method: string }).method = 'POST';
      } catch (err) {
        if (err instanceof TypeError) mutationThrew = true;
      }
      ctx.json({ method: ctx.method, mutationThrew });
    });

    instance = await serve(app, { port: 0 });
    const res = await rawHttpGet(instance.port, 'GET', '/');
    expect(JSON.parse(res.body)).toEqual({ method: 'GET', mutationThrew: true });
  });

  it('NodeBodySource.readTextMappedWithin parses in one hop, falls back when chunked, and propagates downstream errors', async () => {
    const makeStreamReq = (body: string, headers: Record<string, string>) => {
      const stream = Readable.from([Buffer.from(body, 'utf8')]) as Readable & {
        headers: Record<string, string>;
      };
      stream.headers = headers;
      return stream as unknown as ConstructorParameters<typeof NodeBodySource>[0];
    };

    // Fast path: honest Content-Length <= limit
    const fastSrc = new NodeBodySource(
      makeStreamReq('{"n":42}', { 'content-length': '8' })
    );
    await expect(
      fastSrc.readTextMappedWithin(1024, (text) => JSON.parse(text) as { n: number })
    ).resolves.toEqual({ n: 42 });

    // Declined path: chunked (no Content-Length) invokes onDeclined
    const chunkedSrc = new NodeBodySource(makeStreamReq('{"chunked":true}', {}));
    await expect(
      chunkedSrc.readTextMappedWithin(
        1024,
        (t) => t,
        undefined,
        async () => 'declined-fallback'
      )
    ).resolves.toBe('declined-fallback');

    // Downstream transform error must bypass onReadError cleanly
    let readErrCalled = false;
    const errSrc = new NodeBodySource(
      makeStreamReq('{"ok":true}', { 'content-length': '11' })
    );
    await expect(
      errSrc.readTextMappedWithin(
        1024,
        () => {
          throw new Error('DOWNSTREAM_BOOM');
        },
        () => {
          readErrCalled = true;
          throw new Error('MAPPED_READ_ERROR');
        }
      )
    ).rejects.toThrow('DOWNSTREAM_BOOM');
    expect(readErrCalled).toBe(false);
  });
});
