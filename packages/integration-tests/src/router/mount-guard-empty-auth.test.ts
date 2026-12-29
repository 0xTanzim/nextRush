import { appFetch } from '../_test-fetch';
import { createApp } from '@nextrush/core';
import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createRouter } from '@nextrush/router';

describe('empty mount guard must not dispatch later mounted routes', () => {
  it('an empty first mount cannot bypass auth middleware protecting a later nested mount', async () => {
    const app = createApp({ router: createRouter() });
    app.route('/api', createRouter());
    app.use((ctx: Context, next?: () => Promise<void>) => {
      if (ctx.get('x-auth') === 'yes') return next !== undefined ? next() : Promise.resolve();
      ctx.status = 401;
      ctx.json({ error: 'unauthorized' });
      return Promise.resolve();
    });
    const priv = createRouter();
    priv.get('/private', (ctx: Context) => ctx.json({ secret: true }));
    app.route('/api/v1', priv);

    const denied = await appFetch(app, new Request('http://localhost/api/v1/private'));
    expect(denied.status).toBe(401);

    const allowed = await appFetch(app, new Request('http://localhost/api/v1/private', { headers: { 'x-auth': 'yes' } }));
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({ secret: true });
  });

  it('public mount before auth stays reachable while the later private mount still requires auth', async () => {
    const app = createApp({ router: createRouter() });
    app.route('/api', createRouter());
    const pub = createRouter();
    pub.get('/health', (ctx: Context) => ctx.json({ public: true }));
    app.route('/api/public', pub);
    app.use((ctx: Context, next?: () => Promise<void>) => {
      if (ctx.get('x-auth') === 'yes') return next !== undefined ? next() : Promise.resolve();
      ctx.status = 401;
      ctx.json({ error: 'unauthorized' });
      return Promise.resolve();
    });
    const priv = createRouter();
    priv.get('/private', (ctx: Context) => ctx.json({ secret: true }));
    app.route('/api/v1', priv);

    const pubRes = await appFetch(app, new Request('http://localhost/api/public/health'));
    expect(pubRes.status).toBe(200);
    expect(await pubRes.json()).toEqual({ public: true });

    const denied = await appFetch(app, new Request('http://localhost/api/v1/private'));
    expect(denied.status).toBe(401);
  });
});
