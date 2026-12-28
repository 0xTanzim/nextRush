import { describe, expect, it, vi } from 'vitest';
import { createApp } from '@nextrush/core';
import { createAzureEventHandler, createAzureHandler } from '../azure';
import { createGoogleEventHandler, createGoogleHandler, writeGcfResult } from '../google';
import { apigwV1 } from '../mappers/apigw-v1';
import { apigwV2 } from '../mappers/apigw-v2';
import { gcf } from '../mappers/gcf';
import { toVercelWebRequest } from '../vercel';
import type { AzureHttpRequestLike, GcfHttpRequest, GcfHttpResponse } from '../platform-shapes';

interface Recorder {
  statuses: number[];
  headers: [string, string | readonly string[]][];
  body: Uint8Array | null;
}

function newRecorder(): Recorder {
  return { statuses: [], headers: [], body: null };
}

function gcfRes(rec: Recorder, headersSent = false): GcfHttpResponse & { calls: readonly unknown[] } {
  return {
    calls: [],
    get headersSent() {
      return headersSent;
    },
    status(code: number) {
      rec.statuses.push(code);
      return this;
    },
    setHeader(name: string, value: string | readonly string[]) {
      rec.headers.push([name, value]);
      return this;
    },
    send(body: string | Uint8Array) {
      rec.body =
        typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body);
      return this;
    },
  };
}

function azureReq(method: string, url: string, body: Uint8Array, contentType: string): AzureHttpRequestLike {
  return {
    method,
    url,
    headers: [['content-type', contentType]],
    async arrayBuffer() {
      return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
    },
  };
}

function findHeader(rec: Recorder, name: string): string | readonly string[] | undefined {
  let found: string | readonly string[] | undefined;
  for (const [key, value] of rec.headers) {
    if (key.toLowerCase() === name.toLowerCase()) found = value;
  }
  return found;
}

const INVALID_UTF8 = new Uint8Array([0x61, 0xff, 0xfe, 0x62, 0xc3, 0x28]);

function byteEchoApp(): ReturnType<typeof createApp> {
  const app = createApp();
  app.use(async (ctx) => {
    const bytes = await ctx.bodySource.buffer();
    ctx.set('content-type', 'application/octet-stream');
    ctx.send(bytes);
  });
  return app;
}

function multiCookieApp(): ReturnType<typeof createApp> {
  const app = createApp();
  app.use((ctx) => {
    ctx.set('set-cookie', [
      'session=abc; Path=/; HttpOnly',
      'theme=dark; Path=/; Max-Age=3600',
      'trace=xyz; Path=/; SameSite=Lax',
    ]);
    ctx.send('ok');
  });
  return app;
}

describe('Tier-1 serverless handlers execute the request directly', () => {
  it('preserves raw request bytes on Azure for a body declared as text/plain', async () => {
    const handler = createAzureHandler(byteEchoApp());
    const res = await handler(azureReq('POST', 'https://x.azurewebsites.net/api/echo', INVALID_UTF8, 'text/plain'));
    expect(res.status).toBe(200);
    expect(res.body).toBeInstanceOf(Uint8Array);
    expect(Array.from(res.body as Uint8Array)).toEqual(Array.from(INVALID_UTF8));
  });

  it('preserves raw request bytes on GCF for a body declared as text/plain', async () => {
    const handler = createGoogleHandler(byteEchoApp());
    const rec = newRecorder();
    const req: GcfHttpRequest = {
      method: 'POST',
      path: '/echo',
      headers: { 'content-type': 'text/plain' },
      rawBody: INVALID_UTF8,
    };
    await handler(req, gcfRes(rec));
    expect(rec.statuses).toEqual([200]);
    expect(rec.body).not.toBeNull();
    expect(Array.from(rec.body!)).toEqual(Array.from(INVALID_UTF8));
  });

  it('keeps every Set-Cookie value on Azure as a distinct structured cookie', async () => {
    const handler = createAzureHandler(multiCookieApp());
    const res = await handler(azureReq('GET', 'https://x.azurewebsites.net/api/cookies', new Uint8Array(0), 'text/plain'));
    expect(res.status).toBe(200);
    expect(res.headers?.['set-cookie']).toBeUndefined();
    expect(res.cookies?.map((c) => `${c.name}=${c.value}`)).toEqual(['session=abc', 'theme=dark', 'trace=xyz']);
    expect(res.cookies?.[0]?.httpOnly).toBe(true);
    expect(res.cookies?.[1]?.maxAge).toBe(3600);
    expect(res.cookies?.[2]?.sameSite).toBe('Lax');
  });

  it('keeps every Set-Cookie value on GCF as a distinct array entry', async () => {
    const handler = createGoogleHandler(multiCookieApp());
    const rec = newRecorder();
    await handler({ method: 'GET', path: '/cookies', headers: {} }, gcfRes(rec));
    expect(rec.statuses).toEqual([200]);
    expect(findHeader(rec, 'set-cookie')).toEqual([
      'session=abc; Path=/; HttpOnly',
      'theme=dark; Path=/; Max-Age=3600',
      'trace=xyz; Path=/; SameSite=Lax',
    ]);
  });

  it('rejects a malformed Azure request with the named event guard', async () => {
    const handler = createAzureHandler(createApp().use((ctx) => ctx.json({ ok: true })));
    await expect(handler({ method: 'GET' } as AzureHttpRequestLike)).rejects.toMatchObject({
      code: 'SERVERLESS_INVALID_EVENT',
    });
    await expect(handler({ url: 'https://x.azurewebsites.net/api/y' } as AzureHttpRequestLike)).rejects.toMatchObject({
      code: 'SERVERLESS_INVALID_EVENT',
    });
  });

  it('drains waitUntil tasks before the Azure handler returns', async () => {
    let completed = false;
    const app = createApp();
    app.use((ctx) => {
      (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(
        new Promise<void>((resolve) => {
          setTimeout(() => {
            completed = true;
            resolve();
          }, 20);
        })
      );
      ctx.json({ ok: true });
    });
    const handler = createAzureHandler(app);
    const res = await handler(azureReq('GET', 'https://x.azurewebsites.net/api/wait', new Uint8Array(0), 'text/plain'));
    expect(res.status).toBe(200);
    expect(completed).toBe(true);
  });

  it('disables the empty-event-loop wait on the Azure invocation context', async () => {
    const handler = createAzureHandler(createApp().use((ctx) => ctx.json({ ok: true })));
    const invocationContext = {
      invocationId: 'inv-2',
      callbackWaitsForEmptyEventLoop: true,
      getRemainingTimeInMillis: () => 3000,
    };
    await handler(azureReq('GET', 'https://x.azurewebsites.net/api/loop', new Uint8Array(0), 'text/plain'), invocationContext);
    expect(invocationContext.callbackWaitsForEmptyEventLoop).toBe(false);
  });

  it('answers GCF with a 500 JSON boundary when the application throws', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = createApp();
    app.use(() => {
      throw new Error('boom');
    });
    const handler = createGoogleHandler(app);
    const rec = newRecorder();
    await handler({ method: 'GET', path: '/boom', headers: {} }, gcfRes(rec));
    expect(rec.statuses).toEqual([500]);
    expect(String(findHeader(rec, 'content-type'))).toMatch(/^application\/json/);
    expect(JSON.parse(new TextDecoder().decode(rec.body!))).toMatchObject({
      status: 500,
    });
    consoleError.mockRestore();
  });

  it('returns structured 400 JSON for malformed GCF events while Azure rejects SERVERLESS_INVALID_EVENT', async () => {
    const app = createApp().use((ctx) => ctx.json({ ok: true }));
    const gcfHandler = createGoogleHandler(app);
    const azureHandler = createAzureHandler(app);
    const rec = newRecorder();

    await expect(gcfHandler({ headers: {} } as GcfHttpRequest, gcfRes(rec))).resolves.toBeUndefined();
    expect(rec.statuses).toEqual([400]);
    expect(JSON.parse(new TextDecoder().decode(rec.body!))).toMatchObject({
      code: 'SERVERLESS_INVALID_EVENT',
      status: 400,
    });

    await expect(
      azureHandler({
        url: 'https://x.azurewebsites.net/api/test',
        headers: new Headers(),
        async arrayBuffer() {
          return new ArrayBuffer(0);
        },
      } as unknown as AzureHttpRequestLike)
    ).rejects.toMatchObject({
      code: 'SERVERLESS_INVALID_EVENT',
      status: 400,
    });
  });

  it('answers GCF with a 500 JSON boundary when app bootstrap rejects', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const handler = createGoogleHandler(() => Promise.reject(new Error('boot failure')));
    const rec = newRecorder();
    await handler({ method: 'GET', path: '/boot', headers: {} }, gcfRes(rec));
    expect(rec.statuses).toEqual([500]);
    expect(findHeader(rec, 'content-type')).toBe('application/json; charset=utf-8');
    expect(new TextDecoder().decode(rec.body!)).toBe(
      '{"schema":"nextrush.error.v1","error":"HttpError","message":"Internal Server Error","code":"INTERNAL_SERVER_ERROR","status":500}'
    );
    consoleError.mockRestore();
  });

  it('agrees with the preserved struct-based Azure path on a JSON response', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.set('x-trace', 'abc');
      ctx.status = 202;
      ctx.json({ method: ctx.method, path: ctx.path, query: ctx.query });
    });

    const direct = await createAzureHandler(app)(
      azureReq('GET', 'https://x.azurewebsites.net/api/users?a=1', new Uint8Array(0), 'text/plain')
    );
    const struct = await createAzureEventHandler(app)({
      method: 'GET',
      url: 'https://x.azurewebsites.net/api/users?a=1',
    });

    expect(direct.status).toBe(struct.status);
    expect(direct.status).toBe(202);
    expect(direct.headers?.['x-trace']).toBe('abc');
    expect(direct.body).toBe(struct.body);
    expect(JSON.parse(String(direct.body))).toEqual({ method: 'GET', path: '/api/users', query: { a: '1' } });
  });

  it('agrees with the preserved struct-based GCF path on a JSON response', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.set('x-trace', 'abc');
      ctx.status = 202;
      ctx.json({ method: ctx.method, path: ctx.path, query: ctx.query });
    });

    const directRec = newRecorder();
    await createGoogleHandler(app)(
      { method: 'GET', path: '/users', query: { a: '1' }, headers: {} },
      gcfRes(directRec)
    );
    const struct = await createGoogleEventHandler(app)({
      method: 'GET',
      path: '/users',
      query: { a: '1' },
    });

    expect(directRec.statuses).toEqual([struct.statusCode]);
    expect(String(findHeader(directRec, 'x-trace'))).toBe('abc');
    expect(new TextDecoder().decode(directRec.body!)).toBe(struct.body);
  });

  it('does not write a second GCF response when headers were already sent', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const handler = createGoogleHandler(() => Promise.reject(new Error('boot failure')));
    const rec = newRecorder();
    await handler({ method: 'GET', path: '/boot', headers: {} }, gcfRes(rec, true));
    expect(rec.statuses).toEqual([]);
    expect(rec.body).toBeNull();
    consoleError.mockRestore();
  });

  it('drains waitUntil tasks scheduled while reading a streaming response body', async () => {
    let flushed = false;
    const app = createApp();
    app.use(async (ctx) => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new TextEncoder().encode('streamed'));
          (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(
            new Promise<void>((resolve) => {
              setTimeout(() => {
                flushed = true;
                resolve();
              }, 15);
            })
          );
          controller.close();
        },
      });
      ctx.set('content-type', 'text/plain');
      await ctx.sendStream(body);
    });

    const out = await createAzureHandler(app)({
      method: 'GET',
      url: 'https://x.azurewebsites.net/api/stream',
      headers: new Headers(),
      async arrayBuffer() {
        return new ArrayBuffer(0);
      },
    });
    expect(out.status).toBe(200);
    expect(out.body).toBe('streamed');
    expect(flushed).toBe(true);
  });

  it('propagates GCF response-write failures instead of swallowing them into a 500', async () => {
    const app = createApp();
    app.use((ctx) => ctx.json({ ok: true }));
    const writeErr = new Error('broken socket');
    let fallbackAttempts = 0;
    const brokenRes: GcfHttpResponse = {
      headersSent: false,
      status() {
        fallbackAttempts += 1;
        return this;
      },
      setHeader() {
        return this;
      },
      send() {
        throw writeErr;
      },
    };

    await expect(
      createGoogleHandler(app)({ method: 'GET', path: '/ok', headers: {} }, brokenRes)
    ).rejects.toThrow('broken socket');
    expect(fallbackAttempts).toBe(1);
  });

  it('ignores inherited enumerable header and query properties on GCF', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.json({
        auth: ctx.get('authorization') ?? null,
        ownHeader: ctx.get('x-own') ?? null,
        query: ctx.query,
      });
    });

    const headers = Object.create({ authorization: 'Bearer leaked' }) as Record<string, string>;
    headers['x-own'] = 'present';
    const query = Object.create({ tenant: 'leaked' }) as Record<string, string>;
    query.safe = '1';

    const rec = newRecorder();
    await createGoogleHandler(app)(
      { method: 'GET', path: '/check', headers, query },
      gcfRes(rec)
    );
    expect(JSON.parse(new TextDecoder().decode(rec.body!))).toEqual({
      auth: null,
      ownHeader: 'present',
      query: { safe: '1' },
    });
  });

  it('rejects relative paths without a leading slash on Azure and GCF while accepting rooted paths', async () => {
    const app = createApp();
    app.use((ctx) => ctx.json({ path: ctx.path }));

    await expect(
      createAzureHandler(app)({
        method: 'GET',
        url: 'users',
        headers: new Headers(),
        async arrayBuffer() {
          return new ArrayBuffer(0);
        },
      })
    ).rejects.toMatchObject({ code: 'SERVERLESS_INVALID_EVENT', status: 400 });

    const azureOut = await createAzureHandler(app)({
      method: 'GET',
      url: '/users',
      headers: new Headers(),
      async arrayBuffer() {
        return new ArrayBuffer(0);
      },
    });
    expect(azureOut.status).toBe(200);
    expect(JSON.parse(String(azureOut.body))).toEqual({ path: '/users' });

    const rejectedRec = newRecorder();
    await expect(
      createGoogleHandler(app)({ method: 'GET', path: 'users', headers: {} }, gcfRes(rejectedRec))
    ).resolves.toBeUndefined();
    expect(rejectedRec.statuses).toEqual([400]);
    expect(JSON.parse(new TextDecoder().decode(rejectedRec.body!))).toMatchObject({
      code: 'SERVERLESS_INVALID_EVENT',
      status: 400,
    });

    const rec = newRecorder();
    await createGoogleHandler(app)({ method: 'GET', path: '/users', headers: {} }, gcfRes(rec));
    expect(rec.statuses).toEqual([200]);
    expect(JSON.parse(new TextDecoder().decode(rec.body!))).toEqual({ path: '/users' });
  });

  it('wraps invalid HTTP method strings as SERVERLESS_INVALID_EVENT on Azure', async () => {
    const app = createApp();
    app.use((ctx) => ctx.json({ ok: true }));

    await expect(
      createAzureHandler(app)({
        method: 'BAD METHOD',
        url: 'https://x.azurewebsites.net/api/test',
        headers: new Headers(),
        async arrayBuffer() {
          return new ArrayBuffer(0);
        },
      })
    ).rejects.toMatchObject({ code: 'SERVERLESS_INVALID_EVENT', status: 400 });
  });

  it('wraps malformed HTTP header names as SERVERLESS_INVALID_EVENT on Azure and GCF', async () => {
    const app = createApp();
    app.use((ctx) => ctx.json({ ok: true }));

    await expect(
      createAzureHandler(app)({
        method: 'GET',
        url: 'https://x.azurewebsites.net/api/test',
        headers: [['bad header', 'val']],
        async arrayBuffer() {
          return new ArrayBuffer(0);
        },
      })
    ).rejects.toMatchObject({ code: 'SERVERLESS_INVALID_EVENT', status: 400 });

    expect(() =>
      gcf.toRequest({ method: 'GET', path: '/test', headers: { 'bad header': 'val' } })
    ).toThrow(expect.objectContaining({ code: 'SERVERLESS_INVALID_EVENT', status: 400 }));
  });

  it('ignores inherited enumerable headers and query keys across API Gateway v1/v2 and Vercel', () => {
    const inheritedHeaders = Object.create({ authorization: 'Bearer leaked' }) as Record<
      string,
      string
    >;
    inheritedHeaders['x-own'] = 'ok';
    const inheritedQuery = Object.create({ tenant: 'leaked' }) as Record<string, string>;
    inheritedQuery.safe = '1';

    const v1Req = apigwV1.toRequest({
      httpMethod: 'GET',
      path: '/v1',
      headers: inheritedHeaders,
      queryStringParameters: inheritedQuery,
    });
    expect(v1Req.headers.get('authorization')).toBeNull();
    expect(v1Req.headers.get('x-own')).toBe('ok');
    expect(new URL(v1Req.url).searchParams.get('tenant')).toBeNull();
    expect(new URL(v1Req.url).searchParams.get('safe')).toBe('1');

    const v2Req = apigwV2.toRequest({
      version: '2.0',
      rawPath: '/v2',
      headers: inheritedHeaders,
      requestContext: { http: { method: 'GET', path: '/v2' } },
    });
    expect(v2Req.headers.get('authorization')).toBeNull();
    expect(v2Req.headers.get('x-own')).toBe('ok');

    const vercelReq = toVercelWebRequest({
      method: 'GET',
      url: '/vercel',
      headers: inheritedHeaders,
    });
    expect(vercelReq.headers.get('authorization')).toBeNull();
    expect(vercelReq.headers.get('x-own')).toBe('ok');
  });

  it('forwards onError and waitUntilTimeout options on Azure and GCF direct handlers', async () => {
    const failingApp = createApp({
      fetch: { onError: () => new Response('app-default', { status: 500 }) },
    });
    failingApp.use(() => {
      throw new Error('handler boom');
    });
    const onError = vi.fn(() => new Response('custom-err', { status: 502 }));

    const azureOut = await createAzureHandler(failingApp, { onError })(
      azureReq('GET', 'https://x.azurewebsites.net/api/err', new Uint8Array(0), 'text/plain')
    );
    expect(azureOut.status).toBe(502);
    expect(azureOut.body).toBe('custom-err');

    const rec = newRecorder();
    await createGoogleHandler(failingApp, { onError })(
      { method: 'GET', path: '/err', headers: {} },
      gcfRes(rec)
    );
    expect(rec.statuses).toEqual([502]);
    expect(new TextDecoder().decode(rec.body!)).toBe('custom-err');
    expect(onError).toHaveBeenCalledTimes(2);

    const slowWaitApp = createApp();
    slowWaitApp.use((ctx) => {
      (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(new Promise(() => {}));
      ctx.json({ ok: true });
    });
    const t0 = performance.now();
    const res = await createAzureHandler(slowWaitApp, { waitUntilTimeout: 25 })(
      azureReq('GET', 'https://x.azurewebsites.net/api/wait', new Uint8Array(0), 'text/plain')
    );
    const elapsed = performance.now() - t0;
    expect(res.status).toBe(200);
    expect(elapsed).toBeLessThan(1000);

    let finished = false;
    const finiteTaskApp = createApp();
    finiteTaskApp.use((ctx) => {
      (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(
        new Promise<void>((resolve) => {
          setTimeout(() => {
            finished = true;
            resolve();
          }, 30);
        })
      );
      ctx.json({ ok: true });
    });
    await createAzureHandler(finiteTaskApp, { waitUntilTimeout: Infinity })(
      azureReq('GET', 'https://x.azurewebsites.net/api/wait-inf', new Uint8Array(0), 'text/plain')
    );
    expect(finished).toBe(true);
  });

  it('sends a real Node Buffer for GCF binary responses so Express 4 res.send never JSON-serializes bytes', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    const app = createApp();
    app.use((ctx) => {
      ctx.set('content-type', 'image/png');
      ctx.send(pngBytes);
    });

    const received: unknown[] = [];
    const express4StrictRes: GcfHttpResponse = {
      headersSent: false,
      status() {
        return this;
      },
      setHeader() {},
      send(body?: string | Uint8Array) {
        if (typeof body !== 'string' && !Buffer.isBuffer(body)) {
          throw new Error('Express 4 res.send would JSON-serialize non-Buffer Uint8Array');
        }
        received.push(body);
      },
    };

    await createGoogleHandler(app)({ method: 'GET', path: '/img.png', headers: {} }, express4StrictRes);
    expect(received).toHaveLength(1);
    expect(Buffer.isBuffer(received[0])).toBe(true);
    expect([...(received[0] as Buffer)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);

    writeGcfResult(express4StrictRes, {
      statusCode: 200,
      headers: { 'content-type': 'image/png' },
      body: Buffer.from(pngBytes).toString('base64'),
      isBase64Encoded: true,
    });
    expect(received).toHaveLength(2);
    expect(Buffer.isBuffer(received[1])).toBe(true);
    expect([...(received[1] as Buffer)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
  });
});
