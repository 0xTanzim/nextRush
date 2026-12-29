import { sse, stream } from '@nextrush/stream';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { request as httpRequest } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';
import type { NodeContext } from '../context';

let instance: ServerInstance | undefined;

afterEach(async () => {
  await instance?.close();
  instance = undefined;
});

function rawGet(
  port: number,
  path = '/',
  method = 'GET'
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('Node streaming Set-Cookie and multi-header preservation', () => {
  it('preserves all 3 Set-Cookie headers on stream(ctx, ) responses', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/stream', async (ctx) => {
      ctx.set('Set-Cookie', 'a=1; Path=/');
      ctx.set('Set-Cookie', 'b=2; Path=/; HttpOnly');
      ctx.set('Set-Cookie', 'c=3; Path=/; SameSite=Lax');
      await stream(ctx, async (writer) => {
        await writer.write('hello ');
        await writer.write('world');
      });
    });

    instance = await serve(app, { port: 0 });
    const res = await rawGet(instance.port, '/stream');
    expect(res.status).toBe(200);
    expect(res.body).toBe('hello world');
    expect(res.headers['set-cookie']).toEqual([
      'a=1; Path=/',
      'b=2; Path=/; HttpOnly',
      'c=3; Path=/; SameSite=Lax',
    ]);
  });

  it('preserves raw res headers and all Set-Cookie headers on sse(ctx, ) responses', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/sse', async (ctx) => {
      const nodeCtx = ctx as NodeContext;
      nodeCtx.raw.res.setHeader('X-Raw', 'preserve-me');
      nodeCtx.raw.res.setHeader('Set-Cookie', 'raw=0; Path=/');
      ctx.set('X-Raw', 'do-not-clobber');
      ctx.set('Set-Cookie', 'a=1; Path=/');
      ctx.set('Set-Cookie', 'b=2; Path=/');
      ctx.set('Set-Cookie', 'c=3; Path=/');
      await sse(ctx, async (writer) => {
        await writer.write({ data: 'event-1' });
      });
    });

    instance = await serve(app, { port: 0 });
    const res = await rawGet(instance.port, '/sse');
    expect(res.status).toBe(200);
    expect(res.headers['x-raw']).toBe('preserve-me');
    expect(res.headers['set-cookie']).toEqual([
      'raw=0; Path=/',
      'a=1; Path=/',
      'b=2; Path=/',
      'c=3; Path=/',
    ]);
    expect(res.body).toBe('data: event-1\n\n');
  });

  it('preserves all Set-Cookie headers and repeated non-cookie headers on ctx.send(ReadableStream)', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/web-stream', (ctx) => {
      ctx.set('Set-Cookie', 's1=1; Path=/');
      ctx.set('Set-Cookie', 's2=2; Path=/');
      ctx.set('Set-Cookie', 's3=3; Path=/');
      ctx.set('X-Multi', ['v1', 'v2']);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('part-1|'));
          controller.enqueue(new TextEncoder().encode('part-2'));
          controller.close();
        },
      });
      ctx.send(stream);
    });

    instance = await serve(app, { port: 0 });
    const res = await rawGet(instance.port, '/web-stream');
    expect(res.status).toBe(200);
    expect(res.body).toBe('part-1|part-2');
    expect(res.headers['set-cookie']).toEqual([
      's1=1; Path=/',
      's2=2; Path=/',
      's3=3; Path=/',
    ]);
    expect(res.headers['x-multi']).toBe('v1, v2');
  });
});

describe('NodeContext._adoptWebResponse streaming adoption', () => {
  it('streams a returned Response ReadableStream incrementally before final chunk is enqueued and preserves Set-Cookie', async () => {
    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    const app = createApp({ router: createRouter() });
    app.get(
      '/adopt-stream',
      (() => {
        const headers = new Headers({
          'content-type': 'text/plain; charset=utf-8',
          'x-streamed': 'yes',
          'content-length': '9999',
          'content-encoding': 'gzip',
          'transfer-encoding': 'chunked',
        });
        headers.append('set-cookie', 'c1=alpha; Path=/');
        headers.append('set-cookie', 'c2=beta; Path=/');
        const body = new ReadableStream<Uint8Array>({
          start(ctrl) {
            streamController = ctrl;
            ctrl.enqueue(new TextEncoder().encode('first-chunk\n'));
          },
        });
        return new Response(body, { status: 201, headers });
      }) as never
    );

    instance = await serve(app, { port: 0 });

    const abortCtrl = new AbortController();
    const timer = setTimeout(() => abortCtrl.abort(), 500);
    try {
      const res = await fetch(`http://127.0.0.1:${String(instance.port)}/adopt-stream`, {
        signal: abortCtrl.signal,
      });
      clearTimeout(timer);
      expect(res.status).toBe(201);
      expect(res.headers.get('x-streamed')).toBe('yes');
      expect(res.headers.get('content-encoding')).toBeNull();
      expect(res.headers.getSetCookie()).toEqual(['c1=alpha; Path=/', 'c2=beta; Path=/']);

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      const first = await Promise.race([
        reader.read(),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 500)),
      ]);
      expect(first).not.toBe('timeout');
      const firstChunk = first as ReadableStreamReadResult<Uint8Array>;
      expect(firstChunk.done).toBe(false);
      expect(decoder.decode(firstChunk.value)).toBe('first-chunk\n');

      streamController.enqueue(new TextEncoder().encode('second-chunk\n'));
      streamController.close();

      const rest: string[] = [];
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        rest.push(decoder.decode(next.value));
      }
      expect(rest.join('')).toBe('second-chunk\n');
    } finally {
      clearTimeout(timer);
      try {
        streamController.close();
      } catch {
        void 0;
      }
    }
  });

  it('cancels response.body on HEAD requests while preserving status and headers', async () => {
    let cancelled = false;
    let headCtrl!: ReadableStreamDefaultController<Uint8Array>;
    const app = createApp({ router: createRouter() });
    app.head(
      '/head-stream',
      (() => {
        const headers = new Headers({
          'content-type': 'text/plain',
          'x-head': 'preserved',
        });
        headers.append('set-cookie', 'h1=1; Path=/');
        headers.append('set-cookie', 'h2=2; Path=/');
        const body = new ReadableStream<Uint8Array>({
          start(ctrl) {
            headCtrl = ctrl;
          },
          cancel() {
            cancelled = true;
          },
        });
        return new Response(body, { status: 200, headers });
      }) as never
    );

    instance = await serve(app, { port: 0 });
    try {
      const res = await Promise.race([
        rawGet(instance.port, '/head-stream', 'HEAD'),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 500)),
      ]);
      expect(res).not.toBe('timeout');
      const headRes = res as Awaited<ReturnType<typeof rawGet>>;
      expect(headRes.status).toBe(200);
      expect(headRes.body).toBe('');
      expect(headRes.headers['x-head']).toBe('preserved');
      expect(headRes.headers['content-type']).toBe('text/plain');
      expect(headRes.headers['set-cookie']).toEqual(['h1=1; Path=/', 'h2=2; Path=/']);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(cancelled).toBe(true);
    } finally {
      try {
        headCtrl.close();
      } catch {
        void 0;
      }
    }
  });

  it('merges middleware Set-Cookie headers with adopted Response Set-Cookie headers', async () => {
    const app = createApp({ router: createRouter() });
    app.use(async (ctx, next) => {
      ctx.set('Set-Cookie', 'mw=1; Path=/');
      await next();
    });
    app.get(
      '/merge-cookies',
      (() => {
        const headers = new Headers();
        headers.append('set-cookie', 'res1=2; Path=/');
        headers.append('set-cookie', 'res2=3; Path=/');
        return new Response(
          new ReadableStream<Uint8Array>({
            start(ctrl) {
              ctrl.enqueue(new TextEncoder().encode('ok'));
              ctrl.close();
            },
          }),
          { status: 200, headers }
        );
      }) as never
    );

    instance = await serve(app, { port: 0 });
    const res = await rawGet(instance.port, '/merge-cookies');
    expect(res.status).toBe(200);
    expect(res.body).toBe('ok');
    expect(res.headers['set-cookie']).toEqual([
      'mw=1; Path=/',
      'res1=2; Path=/',
      'res2=3; Path=/',
    ]);
  });

  it('cancels body and returns true if response was already committed when _adoptWebResponse is called', async () => {
    const app = createApp({ router: createRouter() });
    let cancelled = false;
    let adopted = false;
    app.get('/already-responded', (ctx) => {
      ctx.json({ already: true });
      const body = new ReadableStream<Uint8Array>({
        cancel() {
          cancelled = true;
        },
      });
      adopted = (ctx as NodeContext)._adoptWebResponse(new Response(body, { status: 200 }));
    });

    instance = await serve(app, { port: 0 });
    const res = await rawGet(instance.port, '/already-responded');
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ already: true });
    expect(adopted).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cancelled).toBe(true);
  });
});
