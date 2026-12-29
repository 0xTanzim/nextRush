import { appFetch } from '../_test-fetch';
import type { Context, Middleware } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createRouter } from '@nextrush/router';
import { createApp } from '@nextrush/core';

function mountedChild() {
  const observed: { middleware?: string; handler?: string } = {};
  const child = createRouter();
  child.use((async (ctx: Context, next: () => Promise<void>): Promise<void> => {
    observed.middleware = ctx.path;
    await next();
  }) as Middleware);
  return { child, observed };
}

describe('mounted prefix strip against the request representation', () => {
  it('strips a space prefix for the percent-encoded request spelling', async () => {
    const { child, observed } = mountedChild();
    child.get('/secret', (ctx) => {
      observed.handler = ctx.path;
      ctx.json({ seen: ctx.path });
    });
    const app = createApp({ router: createRouter() });
    app.route('/a b', child);

    const res = await appFetch(app, new Request('http://localhost/a%20b/secret'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ seen: '/secret' });
    expect(observed.middleware).toBe('/secret');
    expect(observed.handler).toBe('/secret');
  });

  it('strips a non-ASCII UTF-8 prefix for the percent-encoded request spelling', async () => {
    const { child, observed } = mountedChild();
    child.get('/secret', (ctx) => {
      observed.handler = ctx.path;
      ctx.json({ seen: ctx.path });
    });
    const app = createApp({ router: createRouter() });
    app.route('/café', child);

    const res = await appFetch(app, new Request('http://localhost/caf%C3%A9/secret'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ seen: '/secret' });
    expect(observed.middleware).toBe('/secret');
    expect(observed.handler).toBe('/secret');
  });

  it('keeps a child guard keyed on the mount-relative path able to admit the request', async () => {
    const child = createRouter();
    child.use(((ctx: Context, next: () => Promise<void>): Promise<void> => {
      if (!ctx.path.startsWith('/admin')) {
        ctx.status = 403;
        ctx.json({ error: 'forbidden' });
        return Promise.resolve();
      }
      return next();
    }) as Middleware);
    child.get('/admin/secret', (ctx) => {
      ctx.json({ ok: true });
    });
    const app = createApp({ router: createRouter() });
    app.route('/a b', child);

    const res = await appFetch(app, new Request('http://localhost/a%20b/admin/secret'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('strips a mixed-case prefix on a case-sensitive router without folding the remainder', async () => {
    const observed: { middleware?: string; handler?: string } = {};
    const child = createRouter({ caseSensitive: true });
    child.use((async (ctx: Context, next: () => Promise<void>): Promise<void> => {
      observed.middleware = ctx.path;
      await next();
    }) as Middleware);
    child.get('/Secret/Path', (ctx) => {
      observed.handler = ctx.path;
      ctx.json({ seen: ctx.path });
    });
    const app = createApp({ router: createRouter({ caseSensitive: true }) });
    app.route('/Api b', child);

    const res = await appFetch(app, new Request('http://localhost/Api%20b/Secret/Path'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ seen: '/Secret/Path' });
    expect(observed.middleware).toBe('/Secret/Path');
  });

  it('does not strip a differently-cased prefix on a case-sensitive router', async () => {
    const child = createRouter({ caseSensitive: true });
    child.get('/api/secret', (ctx) => {
      ctx.json({ hit: 'child' });
    });
    let seen: string | undefined;
    const app = createApp({ router: createRouter({ caseSensitive: true }) });
    app.use(((ctx: Context, next: () => Promise<void>): Promise<void> => {
      seen = ctx.path;
      return next();
    }) as Middleware);
    app.route('/api', child);

    await appFetch(app, new Request('http://localhost/API/secret'));

    expect(seen).toBe('/API/secret');
  });

  it('restores the outer path for middleware that runs after the mounted dispatch settles', async () => {
    const { child } = mountedChild();
    child.get('/secret', (ctx) => {
      ctx.json({ ok: true });
    });
    const app = createApp({ router: createRouter() });
    let beforeNext: string | undefined;
    let afterNext: string | undefined;
    app.use((async (ctx: Context, next: () => Promise<void>): Promise<void> => {
      beforeNext = ctx.path;
      await next();
      afterNext = ctx.path;
    }) as Middleware);
    app.route('/a b', child);

    const res = await appFetch(app, new Request('http://localhost/a%20b/secret'));

    expect(res.status).toBe(200);
    expect(beforeNext).toBe('/a%20b/secret');
    expect(afterNext).toBe('/a%20b/secret');
  });
});
