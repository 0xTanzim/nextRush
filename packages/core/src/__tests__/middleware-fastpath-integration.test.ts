import type { Middleware } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { createMockContext } from './_shared/create-mock-context';

function routerRoutes(): Middleware {
  return async (ctx, next) => {
    if (ctx.method === 'GET' && ctx.path === '/hello') {
      ctx.status = 200;
      (ctx as { responded: boolean }).responded = true;
      ctx.json({ message: 'hello' });
      return;
    }
    if (ctx.method === 'GET' && ctx.path.startsWith('/users/')) {
      ctx.params = { id: ctx.path.slice('/users/'.length) };
      ctx.status = 200;
      (ctx as { responded: boolean }).responded = true;
      ctx.json({ id: ctx.params.id });
      return;
    }
    if (ctx.method === 'POST' && ctx.path === '/users') {
      ctx.status = 201;
      (ctx as { responded: boolean }).responded = true;
      ctx.json({ created: true });
      return;
    }
    if (next) {
      await next();
    }
  };
}

describe('single-middleware fast path: app integration (§8.1)', () => {
  it('serves a static GET route with a 200 body', async () => {
    const app = createApp();
    app.route('/', { routes: routerRoutes });
    const handler = app.callback();

    const ctx = createMockContext({ method: 'GET', path: '/hello' });
    await handler(ctx);

    expect(ctx.status).toBe(200);
    expect(ctx.json).toHaveBeenCalledWith({ message: 'hello' });
  });

  it('serves a param route with the parsed param', async () => {
    const app = createApp();
    app.route('/', { routes: routerRoutes });
    const handler = app.callback();

    const ctx = createMockContext({ method: 'GET', path: '/users/42' });
    await handler(ctx);

    expect(ctx.status).toBe(200);
    expect(ctx.params).toEqual({ id: '42' });
    expect(ctx.json).toHaveBeenCalledWith({ id: '42' });
  });

  it('serves a POST route with a 201', async () => {
    const app = createApp();
    app.route('/', { routes: routerRoutes });
    const handler = app.callback();

    const ctx = createMockContext({ method: 'POST', path: '/users' });
    await handler(ctx);

    expect(ctx.status).toBe(201);
    expect(ctx.json).toHaveBeenCalledWith({ created: true });
  });

  it('falls through cleanly on an unmatched path (404 fall-through, lone tail next resolves)', async () => {
    const app = createApp();
    app.route('/', { routes: routerRoutes });
    const handler = app.callback();

    const ctx = createMockContext({ method: 'GET', path: '/nope' });
    await expect(handler(ctx)).resolves.toBeUndefined();
    expect(ctx.responded).toBe(false);
    expect(ctx.json).not.toHaveBeenCalled();
  });
});
