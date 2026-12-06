import { createApp } from '@nextrush/core';
import { describe, expect, it } from 'vitest';
import {
  createAzureEventHandler,
  createGoogleEventHandler,
  createLambdaHandler,
  createVercelHandler,
  toVercelWebRequest,
} from '../index.js';
import type { VercelIncomingMessageLike, VercelServerResponseLike } from '../vercel';

function createNodeRes() {
  const headers: Record<string, string | string[]> = {};
  const chunks: Uint8Array[] = [];
  const res: VercelServerResponseLike & {
    statusCode: number;
    headers: Record<string, string | string[]>;
    ended: boolean;
    bodyJson(): unknown;
  } = {
    statusCode: 200,
    headers,
    headersSent: false,
    ended: false,
    setHeader(name: string, value: string | readonly string[]) {
      headers[name.toLowerCase()] = Array.isArray(value) ? [...value] : (value as string);
      return this;
    },
    write(chunk: unknown) {
      this.headersSent = true;
      chunks.push(
        typeof chunk === 'string'
          ? new TextEncoder().encode(chunk)
          : chunk instanceof Uint8Array
            ? chunk
            : new TextEncoder().encode(String(chunk))
      );
      return true;
    },
    end(chunk?: unknown) {
      if (chunk !== undefined) {
        this.write(chunk);
      }
      this.headersSent = true;
      this.ended = true;
      return this;
    },
    once() {
      return this;
    },
    bodyJson() {
      const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      return JSON.parse(new TextDecoder().decode(merged));
    },
  };
  return res;
}

describe('HTTP QUERY method in @nextrush/adapter-serverless', () => {
  it('dispatches QUERY with JSON body across API GW v2 and v1 mappers', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      if (ctx.method === 'QUERY') {
        const body = await ctx.bodySource.json();
        ctx.json({ method: ctx.method, path: ctx.path, body });
        return;
      }
      ctx.status = 405;
    });

    const handler = createLambdaHandler(app);

    const v2Result = await handler(
      {
        version: '2.0',
        rawPath: '/tenants/acme/search',
        headers: { 'content-type': 'application/json' },
        requestContext: { http: { method: 'QUERY', path: '/tenants/acme/search' } },
        body: JSON.stringify({ q: 'lambda-v2' }),
      },
      {} as never
    );
    expect(v2Result.statusCode).toBe(200);
    expect(JSON.parse(v2Result.body)).toEqual({
      method: 'QUERY',
      path: '/tenants/acme/search',
      body: { q: 'lambda-v2' },
    });

    const v1Result = await handler(
      {
        httpMethod: 'QUERY',
        path: '/tenants/acme/search',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: 'apigw-v1' }),
      },
      {} as never
    );
    expect(v1Result.statusCode).toBe(200);
    expect(JSON.parse(v1Result.body)).toEqual({
      method: 'QUERY',
      path: '/tenants/acme/search',
      body: { q: 'apigw-v1' },
    });
  });

  it('dispatches QUERY with JSON body via Vercel handler.fetch()', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      if (ctx.method === 'QUERY') {
        const body = await ctx.bodySource.json();
        ctx.json({ method: ctx.method, path: ctx.path, body });
        return;
      }
      ctx.status = 405;
    });

    const vercelHandler = createVercelHandler(app);
    const res = await vercelHandler.fetch(
      new Request('https://example.vercel.app/search', {
        method: 'QUERY',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ filter: 'vercel' }),
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      method: 'QUERY',
      path: '/search',
      body: { filter: 'vercel' },
    });
  });

  it('converts QUERY requests via toVercelWebRequest() and Node (req, res) createVercelHandler()', async () => {
    const rawPayload = { q: 'node-vercel', limit: 25 };
    const incoming: VercelIncomingMessageLike = {
      method: 'QUERY',
      url: '/search?view=compact',
      headers: {
        host: 'example.vercel.app',
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
      },
      body: rawPayload,
    };

    const webReq = toVercelWebRequest(incoming);
    expect(webReq.method).toBe('QUERY');
    expect(webReq.url).toBe('https://example.vercel.app/search?view=compact');
    expect(JSON.parse(await webReq.text())).toEqual(rawPayload);

    const app = createApp();
    app.use(async (ctx) => {
      if (ctx.method === 'QUERY') {
        const body = await ctx.bodySource.json();
        ctx.json({ method: ctx.method, path: ctx.path, body });
        return;
      }
      ctx.status = 405;
    });

    const vercelHandler = createVercelHandler(app);
    const nodeRes = createNodeRes();
    await vercelHandler(incoming, nodeRes);
    expect(nodeRes.statusCode).toBe(200);
    expect(nodeRes.ended).toBe(true);
    expect(nodeRes.bodyJson()).toEqual({
      method: 'QUERY',
      path: '/search',
      body: rawPayload,
    });
  });

  it('dispatches QUERY across GCF, Azure, and base64/empty API GW v1 and v2 events', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      if (ctx.method === 'QUERY') {
        const text = await ctx.bodySource.text();
        const parsed = text.length > 0 ? JSON.parse(text) : null;
        ctx.json({ method: ctx.method, path: ctx.path, parsed });
        return;
      }
      ctx.status = 405;
    });

    const gcfHandler = createGoogleEventHandler(app);
    const gcfRes = await gcfHandler({
      method: 'QUERY',
      path: '/gcf-search',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ runtime: 'gcf' }),
    });
    expect(gcfRes.statusCode).toBe(200);
    expect(JSON.parse(gcfRes.body)).toEqual({
      method: 'QUERY',
      path: '/gcf-search',
      parsed: { runtime: 'gcf' },
    });

    const azureHandler = createAzureEventHandler(app);
    const azureRes = await azureHandler({
      method: 'QUERY',
      url: '/azure-search',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ runtime: 'azure' }),
    });
    expect(azureRes.status).toBe(200);
    expect(JSON.parse(azureRes.body)).toEqual({
      method: 'QUERY',
      path: '/azure-search',
      parsed: { runtime: 'azure' },
    });

    const lambdaHandler = createLambdaHandler(app);
    const encoded = Buffer.from(JSON.stringify({ b64: true })).toString('base64');

    const v2B64 = await lambdaHandler(
      {
        version: '2.0',
        rawPath: '/v2-b64',
        headers: { 'content-type': 'application/json' },
        requestContext: { http: { method: 'QUERY', path: '/v2-b64' } },
        body: encoded,
        isBase64Encoded: true,
      },
      {} as never
    );
    expect(v2B64.statusCode).toBe(200);
    expect(JSON.parse(v2B64.body)).toEqual({
      method: 'QUERY',
      path: '/v2-b64',
      parsed: { b64: true },
    });

    const v1Empty = await lambdaHandler(
      {
        httpMethod: 'QUERY',
        path: '/v1-empty',
        headers: {},
      },
      {} as never
    );
    expect(v1Empty.statusCode).toBe(200);
    expect(JSON.parse(v1Empty.body)).toEqual({
      method: 'QUERY',
      path: '/v1-empty',
      parsed: null,
    });
  });
});
