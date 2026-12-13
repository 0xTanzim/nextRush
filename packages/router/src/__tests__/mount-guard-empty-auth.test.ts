import { createApp } from '@nextrush/core';
import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createRouter } from '../router';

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

    const denied = await app.fetch(new Request('http://localhost/api/v1/private'));
    expect(denied.status).toBe(401);

    const allowed = await app.fetch(new Request('http://localhost/api/v1/private', { headers: { 'x-auth': 'yes' } }));
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({ secret: true });
  });
});
