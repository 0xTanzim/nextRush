import { appFetch } from './_test-fetch';
import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { cors } from '@nextrush/cors';
import { acceptQuery, createApp, createRouter } from '../index.js';
import { serve } from '../serve.js';
import { AcceptQuery, Body, Controller, HttpQuery, Query, registerControllers, type AppLike } from '../class.js';

describe('HTTP QUERY end-to-end in nextrush and nextrush/class', () => {
  it('supports app.query() with acceptQuery() and @HttpQuery + @AcceptQuery', async () => {
    const app = createApp();
    app.use(async (ctx, next) => {
      if (ctx.method === 'QUERY') ctx.body = await ctx.bodySource.json();
      await next();
    });

    app.query('/functional', acceptQuery(['application/json']), (ctx) => {
      ctx.json({ kind: 'functional', body: ctx.body });
    });

    @Controller('/class')
    class QueryCtrl {
      @HttpQuery('/search')
      @AcceptQuery('application/json')
      search(@Query('limit') limit: string | undefined, @Body() body: { term: string }) {
        return { kind: 'class', limit, term: body.term };
      }
    }
    registerControllers(app as unknown as AppLike, [QueryCtrl]);

    const fnRes = await appFetch(app, 
      new Request('http://localhost/functional', {
        method: 'QUERY',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: 'hello' }),
      })
    );
    expect(fnRes.status).toBe(200);
    expect(await fnRes.json()).toEqual({ kind: 'functional', body: { q: 'hello' } });

    const clsRes = await appFetch(app, 
      new Request('http://localhost/class/search?limit=10', {
        method: 'QUERY',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ term: 'nextrush' }),
      })
    );
    expect(clsRes.status).toBe(200);
    expect(await clsRes.json()).toEqual({ kind: 'class', limit: '10', term: 'nextrush' });
  });

  it('integrates cors() preflight, exposed Accept-Query header, and allowedMethods() on non-CORS OPTIONS', async () => {
    const app = createApp();
    const router = createRouter();
    router.query('/search', acceptQuery(['application/json', 'application/sql']), (ctx) =>
      ctx.json({ ok: true })
    );

    app.use(
      cors({
        origin: 'https://app.example.com',
        exposedHeaders: ['Accept-Query'],
      })
    );
    app.use(router.allowedMethods());
    app.route('/', router);
    await app.ready();

    const preflightRes = await appFetch(app, 
      new Request('http://localhost/search', {
        method: 'OPTIONS',
        headers: {
          origin: 'https://app.example.com',
          'access-control-request-method': 'QUERY',
        },
      })
    );
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get('access-control-allow-origin')).toBe('https://app.example.com');
    expect(preflightRes.headers.get('access-control-allow-methods')).toContain('QUERY');

    const nonCorsOptions = await appFetch(app, 
      new Request('http://localhost/search', { method: 'OPTIONS' })
    );
    expect(nonCorsOptions.status).toBe(200);
    expect(nonCorsOptions.headers.get('allow')).toContain('QUERY');
    expect(nonCorsOptions.headers.get('accept-query')).toBe('application/json, application/sql');

    const queryCorsRes = await appFetch(app, 
      new Request('http://localhost/search', {
        method: 'QUERY',
        headers: {
          origin: 'https://app.example.com',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ q: 'hi' }),
      })
    );
    expect(queryCorsRes.status).toBe(200);
    expect(queryCorsRes.headers.get('access-control-expose-headers')).toBe('Accept-Query');
    expect(queryCorsRes.headers.get('accept-query')).toBe('application/json, application/sql');
  });

  it('streams chunked HTTP/1.1 QUERY body over real Node socket and fires ctx.signal on mid-body abort', async () => {
    const app = createApp();
    let resolveAborted!: () => void;
    const abortedPromise = new Promise<void>((resolve) => {
      resolveAborted = resolve;
    });

    app.query('/chunked', async (ctx) => {
      const text = await ctx.bodySource.text();
      ctx.json({ received: text });
    });

    app.query('/abort', async (ctx) => {
      ctx.signal.addEventListener('abort', () => resolveAborted(), { once: true });
      let readAborted = false;
      try {
        await ctx.bodySource.text();
      } catch {
        readAborted = true;
      }
      if (readAborted && !ctx.responded) {
        ctx.status = 499;
      }
    });

    const server = await serve(app, { port: 0, host: '127.0.0.1' });
    try {
      const chunkedBody = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: server.port,
            path: '/chunked',
            method: 'QUERY',
            headers: {
              'content-type': 'text/plain',
              'transfer-encoding': 'chunked',
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () =>
              resolve({
                status: res.statusCode ?? 0,
                body: Buffer.concat(chunks).toString('utf8'),
              })
            );
          }
        );
        req.on('error', reject);
        req.write('SELECT * ');
        req.write('FROM orders;');
        req.end();
      });

      expect(chunkedBody.status).toBe(200);
      expect(JSON.parse(chunkedBody.body)).toEqual({ received: 'SELECT * FROM orders;' });

      await new Promise<void>((resolve) => {
        const req = http.request({
          hostname: '127.0.0.1',
          port: server.port,
          path: '/abort',
          method: 'QUERY',
          headers: {
            'content-type': 'text/plain',
            'content-length': '1000',
          },
        });
        req.on('error', () => resolve());
        req.write('partial-body-chunk');
        setTimeout(() => {
          req.destroy();
          resolve();
        }, 20);
      });

      await Promise.race([
        abortedPromise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Expected ctx.signal abort event')), 2000)
        ),
      ]);
    } finally {
      await server.close();
    }
  });
});
