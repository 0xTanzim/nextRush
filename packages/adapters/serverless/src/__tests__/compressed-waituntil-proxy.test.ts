import { gzipSync } from 'node:zlib';
import { createApp } from '@nextrush/core';
import { describe, expect, it } from 'vitest';
import { createServerlessAdapter } from '../adapter';
import { dispatchToPlatformResponse } from '../direct';
import { readResponsePayload } from '../mappers/_shared';
import { apigwV2 } from '../mappers/apigw-v2';
import { createVercelHandler, toVercelWebRequest } from '../vercel';

describe('serverless compressed textual payload preservation', () => {
  it.each(['gzip', 'br', 'deflate', 'gzip, br'])(
    'base64-encodes application/json and text/plain when content-encoding is %j',
    async (encoding) => {
      const jsonBytes = new Uint8Array(gzipSync(Buffer.from('{"ok":true,"unicode":"🚀"}', 'utf8')));
      const res = new Response(jsonBytes, {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'content-encoding': encoding,
        },
      });
      const payload = await readResponsePayload(res);
      expect(payload.isBase64Encoded).toBe(true);
      expect(Buffer.from(payload.body, 'base64').equals(jsonBytes)).toBe(true);

      const textRes = new Response(jsonBytes, {
        status: 200,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'content-encoding': encoding,
        },
      });
      const textPayload = await readResponsePayload(textRes);
      expect(textPayload.isBase64Encoded).toBe(true);
      expect(Buffer.from(textPayload.body, 'base64').equals(jsonBytes)).toBe(true);
    },
  );

  it('preserves plain UTF-8 text when content-encoding is absent or identity', async () => {
    for (const headers of [
      { 'content-type': 'application/json' },
      { 'content-type': 'application/json', 'content-encoding': 'identity' },
    ] as HeadersInit[]) {
      const res = new Response('{"ok":true}', { status: 200, headers });
      const payload = await readResponsePayload(res);
      expect(payload).toEqual({ body: '{"ok":true}', isBase64Encoded: false });
    }
  });

  it('returns raw Uint8Array bytes from direct dispatch when compressed textual response is returned', async () => {
    const gz = new Uint8Array(gzipSync(Buffer.from('{"direct":true}', 'utf8')));
    const out = await dispatchToPlatformResponse(
      () =>
        new Response(gz, {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'content-encoding': 'gzip',
          },
        }),
      new Request('https://example.com/gz'),
      undefined,
    );
    expect(out.body).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(out.body as Uint8Array).equals(gz)).toBe(true);
  });
});

describe('createServerlessAdapter waitUntilTimeout forwarding', () => {
  it('bounds waitUntil drain using options.waitUntilTimeout instead of dropping it', async () => {
    const app = createApp();
    app.use((ctx) => {
      (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(new Promise(() => {}));
      ctx.json({ ok: true });
    });

    const handler = createServerlessAdapter({
      mappers: [apigwV2],
      provider: 'apigw-v2',
      waitUntilTimeout: 30,
    }).createHandler(app);

    const t0 = performance.now();
    const res = await handler({
      version: '2.0',
      rawPath: '/slow-wait',
      headers: {},
      requestContext: { http: { method: 'GET', path: '/slow-wait' } },
    });
    const elapsed = performance.now() - t0;

    expect(res.statusCode).toBe(200);
    expect(elapsed).toBeLessThan(1000);
  });
});

describe('Vercel proxy trust gating for forwarded headers', () => {
  it('ignores spoofed x-forwarded-proto and x-forwarded-host by default (proxy: false)', () => {
    const req = {
      method: 'GET',
      url: '/api/check',
      headers: {
        host: 'app.example.com',
        'x-forwarded-proto': 'http',
        'x-forwarded-host': 'evil.attacker.example',
        'x-forwarded-for': '203.0.113.99',
      },
    };
    const webReq = toVercelWebRequest(req);
    expect(webReq.url).toBe('https://app.example.com/api/check');
    expect(webReq.headers.get('x-forwarded-host')).toBeNull();
    expect(webReq.headers.get('x-forwarded-proto')).toBeNull();
  });

  it('uses sanitized x-forwarded-proto and x-forwarded-host when proxy trust is enabled', () => {
    const req = {
      method: 'GET',
      url: '/api/check',
      headers: {
        host: 'internal.local',
        'x-forwarded-proto': 'http',
        'x-forwarded-host': 'public.vercel.app',
      },
    };
    const webReq = toVercelWebRequest(req, 1);
    expect(webReq.url).toBe('http://public.vercel.app/api/check');
  });

  it('gates createVercelHandler Node invocation forwarded headers on app.options.proxy', async () => {
    const untrustedApp = createApp({ proxy: false });
    let untrustedUrl = '';
    untrustedApp.use((ctx) => {
      untrustedUrl = (ctx.raw as { req: Request }).req.url;
      ctx.json({ url: ctx.url });
    });
    const untrustedHandler = createVercelHandler(untrustedApp);
    const res1 = {
      statusCode: 200,
      headersSent: false,
      setHeader() {},
      write() {
        return true;
      },
      end() {
        this.headersSent = true;
      },
    };
    await untrustedHandler(
      {
        method: 'GET',
        url: '/whoami',
        headers: {
          host: 'real.example.com',
          'x-forwarded-proto': 'http',
          'x-forwarded-host': 'evil.example.com',
        },
      },
      res1,
    );
    expect(untrustedUrl).toBe('https://real.example.com/whoami');

    const trustedApp = createApp({ proxy: 1 });
    let trustedUrl = '';
    trustedApp.use((ctx) => {
      trustedUrl = (ctx.raw as { req: Request }).req.url;
      ctx.json({ url: ctx.url });
    });
    const trustedHandler = createVercelHandler(trustedApp);
    await trustedHandler(
      {
        method: 'GET',
        url: '/whoami',
        headers: {
          host: 'internal.local',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'trusted.vercel.app',
        },
      },
      res1,
    );
    expect(trustedUrl).toBe('https://trusted.vercel.app/whoami');
  });

  it('memoizes async AppSource once, handles init rejection with 500 JSON, and gates proxy 0 / [] and capitalized headers', async () => {
    const zeroReq = toVercelWebRequest(
      {
        method: 'GET',
        url: '/x',
        headers: {
          Host: 'real.example.com',
          'X-Forwarded-Proto': 'http',
          'X-Forwarded-Host': 'evil.example.com',
        },
      },
      0 as never,
    );
    expect(zeroReq.url).toBe('https://real.example.com/x');
    expect(zeroReq.headers.get('x-forwarded-host')).toBeNull();

    const emptyArrReq = toVercelWebRequest(
      {
        method: 'GET',
        url: '/x',
        headers: {
          Host: 'real.example.com',
          'X-Forwarded-Proto': 'http',
          'X-Forwarded-Host': 'evil.example.com',
        },
      },
      [],
    );
    expect(emptyArrReq.url).toBe('https://real.example.com/x');

    const capTrusted = toVercelWebRequest(
      {
        method: 'GET',
        url: '/x',
        headers: {
          Host: 'internal.local',
          'X-Forwarded-Proto': 'http',
          'X-Forwarded-Host': 'public.vercel.app',
        },
      },
      1,
    );
    expect(capTrusted.url).toBe('http://public.vercel.app/x');

    let factoryCalls = 0;
    const handler = createVercelHandler(async () => {
      factoryCalls += 1;
      const app = createApp({ proxy: 1 });
      app.use((ctx) => ctx.json({ url: (ctx.raw as { req: Request }).req.url }));
      return app;
    });
    const makeRes = () => {
      let body = '';
      return {
        statusCode: 200,
        headersSent: false,
        setHeader() {},
        write(chunk: unknown) {
          body += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk as Uint8Array);
          return true;
        },
        end(chunk?: unknown) {
          if (chunk !== undefined) this.write(chunk);
          this.headersSent = true;
        },
        getBody: () => body,
      };
    };

    const resA = makeRes();
    const resB = makeRes();
    await handler(
      {
        method: 'GET',
        url: '/once',
        headers: {
          Host: 'internal.local',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'app.vercel.app',
        },
      },
      resA,
    );
    await handler({ method: 'GET', url: '/twice', headers: { Host: 'app.vercel.app' } }, resB);
    expect(factoryCalls).toBe(1);
    expect(JSON.parse(resA.getBody())).toEqual({ url: 'https://app.vercel.app/once' });

    const failingHandler = createVercelHandler(async () => {
      throw new Error('init boom');
    });
    const failRes = makeRes();
    await failingHandler({ method: 'GET', url: '/fail', headers: {} }, failRes);
    expect(failRes.statusCode).toBe(500);
    expect(JSON.parse(failRes.getBody())).toMatchObject({
      schema: 'nextrush.error.v1',
      status: 500,
    });
  });

  it('bounds waitUntil drain in createVercelHandler using drainTrackedWaitUntils for NaN/negative/short timeouts', async () => {
    const app = createApp();
    app.use((ctx) => {
      (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(new Promise(() => {}));
      ctx.json({ ok: true });
    });
    const handler = createVercelHandler(app, { waitUntilTimeout: Number.NaN });
    const res = {
      statusCode: 200,
      headersSent: false,
      setHeader() {},
      write() {
        return true;
      },
      end() {
        this.headersSent = true;
      },
    };
    const t0 = performance.now();
    await handler({ method: 'GET', url: '/wait-nan', headers: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
