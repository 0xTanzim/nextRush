import { describe, expect, it } from 'vitest';
import type { Middleware, Router } from '@nextrush/types';
import { createApp } from '../application';

const routesMiddleware: Middleware = () => Promise.resolve();

function fakeRouter(): Router {
  return {
    routes: () => routesMiddleware,
    get: () => undefined,
  } as unknown as Router;
}

describe('Application.syncDispatchSafe', () => {
  it('is true when the mounted router is the only middleware', async () => {
    const app = createApp({ router: fakeRouter() });
    app.get('/', (ctx) => ctx.json({ ok: true }));

    await app.ready();

    expect(app.syncDispatchSafe).toBe(true);
  });

  it('is false when any application middleware is registered', async () => {
    const app = createApp({ router: fakeRouter() });
    app.use(async (_ctx, next) => {
      await next();
    });
    app.get('/', (ctx) => ctx.json({ ok: true }));

    await app.ready();

    expect(app.syncDispatchSafe).toBe(false);
  });

  it('is false for an application with no router', async () => {
    const app = createApp();
    app.use(async (_ctx, next) => {
      await next();
    });

    await app.ready();

    expect(app.syncDispatchSafe).toBe(false);
  });
});
