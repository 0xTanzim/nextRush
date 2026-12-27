import { createApp } from '@nextrush/core';
import { describe, expect, it } from 'vitest';
import { createCloudflareHandler, createFetchHandler } from '../adapter';
import type { EdgeContext, EdgeExecutionContext } from '../context';

function makeExecCtx(): EdgeExecutionContext {
  return { waitUntil: () => undefined };
}

describe('edge request extras isolation', () => {
  it('does not leak Cloudflare env into a re-entrantly invoked fetch handler', async () => {
    const innerApp = createApp();
    let seenInnerEnv: unknown = 'UNSET';
    innerApp.use(async (ctx) => {
      const edge = ctx as unknown as EdgeContext;
      seenInnerEnv = edge.env;
      ctx.json({ env: edge.env ?? null });
    });
    const fetchHandler = createFetchHandler(innerApp);

    const outerApp = createApp();
    outerApp.use(async (ctx) => {
      const innerRes = await fetchHandler(
        new Request('http://localhost/inner'),
        makeExecCtx(),
        '198.51.100.2'
      );
      ctx.json({ inner: await innerRes.json() });
    });
    const cfHandler = createCloudflareHandler<{ SECRET: string }>(outerApp);

    await fetchHandler(new Request('http://localhost/inner'));
    await cfHandler.fetch(
      new Request('http://localhost/outer'),
      { SECRET: 'cf-only' },
      makeExecCtx()
    );

    const res = await cfHandler.fetch(
      new Request('http://localhost/outer'),
      { SECRET: 'cf-only' },
      makeExecCtx()
    );
    expect(res.status).toBe(200);
    expect(seenInnerEnv).toBeUndefined();
  });

  it('does not leak platformPeerIp from a fetch handler into a re-entrantly invoked Cloudflare handler', async () => {
    const cfApp = createApp();
    let seenCfIp: string | undefined;
    cfApp.use(async (ctx) => {
      seenCfIp = ctx.ip;
      ctx.json({ ip: ctx.ip });
    });
    const cfHandler = createCloudflareHandler<{ TENANT: string }>(cfApp);

    const outerApp = createApp();
    outerApp.use(async (ctx) => {
      const cfRes = await cfHandler.fetch(
        new Request('http://localhost/cf'),
        { TENANT: 'acme' },
        makeExecCtx()
      );
      ctx.json({ cf: await cfRes.json() });
    });
    const fetchHandler = createFetchHandler(outerApp);

    await cfHandler.fetch(
      new Request('http://localhost/cf'),
      { TENANT: 'warm' },
      makeExecCtx()
    );
    await fetchHandler(new Request('http://localhost/outer'));

    const res = await fetchHandler(
      new Request('http://localhost/outer'),
      makeExecCtx(),
      '198.51.100.77'
    );
    expect(res.status).toBe(200);
    expect(seenCfIp).toBe('');
  });

  it('keeps concurrent async fetchHandler requests isolated with distinct executionContext and platformPeerIp', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      const edge = ctx as unknown as EdgeContext;
      const delay = ctx.headers['x-delay'] === 'long' ? 25 : 2;
      await new Promise((r) => setTimeout(r, delay));
      const tag = ctx.headers['x-tag'];
      edge.waitUntil(Promise.resolve(tag));
      ctx.json({ tag, ip: ctx.ip });
    });
    const handler = createFetchHandler(app);

    const waitedA: Promise<unknown>[] = [];
    const waitedB: Promise<unknown>[] = [];
    const ctxA: EdgeExecutionContext = { waitUntil: (p) => { waitedA.push(p); } };
    const ctxB: EdgeExecutionContext = { waitUntil: (p) => { waitedB.push(p); } };

    const [resA, resB] = await Promise.all([
      handler(
        new Request('http://localhost/req', { headers: { 'x-tag': 'A', 'x-delay': 'long' } }),
        ctxA,
        '198.51.100.1'
      ),
      handler(
        new Request('http://localhost/req', { headers: { 'x-tag': 'B', 'x-delay': 'short' } }),
        ctxB,
        '203.0.113.2'
      ),
    ]);

    expect(await resA.json()).toEqual({ tag: 'A', ip: '198.51.100.1' });
    expect(await resB.json()).toEqual({ tag: 'B', ip: '203.0.113.2' });
    expect(await Promise.all(waitedA)).toEqual(['A']);
    expect(await Promise.all(waitedB)).toEqual(['B']);
  });

  it('keeps concurrent async createCloudflareHandler requests isolated with distinct env objects', async () => {
    interface Env {
      readonly TENANT: string;
      readonly SECRET: string;
    }
    const app = createApp();
    app.use(async (ctx) => {
      const edge = ctx as unknown as EdgeContext<Env>;
      const delay = ctx.headers['x-delay'] === 'long' ? 25 : 2;
      await new Promise((r) => setTimeout(r, delay));
      edge.waitUntil(Promise.resolve(edge.env?.TENANT));
      ctx.json({ tenant: edge.env?.TENANT, secret: edge.env?.SECRET });
    });
    const cfHandler = createCloudflareHandler<Env>(app);

    const waitedA: Promise<unknown>[] = [];
    const waitedB: Promise<unknown>[] = [];
    const waitedC: Promise<unknown>[] = [];
    const ctxA: EdgeExecutionContext = { waitUntil: (p) => { waitedA.push(p); } };
    const ctxB: EdgeExecutionContext = { waitUntil: (p) => { waitedB.push(p); } };
    const ctxC: EdgeExecutionContext = { waitUntil: (p) => { waitedC.push(p); } };

    const [resA, resB, resC] = await Promise.all([
      cfHandler.fetch(
        new Request('http://localhost/cf', { headers: { 'x-delay': 'long' } }),
        { TENANT: 'alpha', SECRET: 's-alpha' },
        ctxA
      ),
      cfHandler.fetch(
        new Request('http://localhost/cf', { headers: { 'x-delay': 'short' } }),
        { TENANT: 'beta', SECRET: 's-beta' },
        ctxB
      ),
      cfHandler.fetch(
        new Request('http://localhost/cf', { headers: { 'x-delay': 'short' } }),
        { TENANT: 'gamma', SECRET: 's-gamma' },
        ctxC
      ),
    ]);

    expect(await resA.json()).toEqual({ tenant: 'alpha', secret: 's-alpha' });
    expect(await resB.json()).toEqual({ tenant: 'beta', secret: 's-beta' });
    expect(await resC.json()).toEqual({ tenant: 'gamma', secret: 's-gamma' });
    expect(await Promise.all(waitedA)).toEqual(['alpha']);
    expect(await Promise.all(waitedB)).toEqual(['beta']);
    expect(await Promise.all(waitedC)).toEqual(['gamma']);
  });
});
