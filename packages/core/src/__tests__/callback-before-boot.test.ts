import type { Context, Router } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import { createMockContext } from './_shared/create-mock-context';

const routeHandler = (ctx: Context): void => {
  ctx.json({ ok: true });
};

function fakeRouter(): Router {
  const r = createCompilableTestRouter();
  r.get('/*', routeHandler);
  r.routes = () => routeHandler;
  return r;
}

describe('callback() before boot — an owned router', () => {
  it('throws instead of composing a stack with no router mounted', () => {
    const app = createApp({ router: fakeRouter() });

    expect(() => app.callback()).toThrow();
  });

  it('names what is wrong, what it would cause, and how to fix it', () => {
    const app = createApp({ router: fakeRouter() });

    const message = (() => {
      try {
        app.callback();
      } catch (error) {
        return (error as Error).message;
      }
      return '';
    })();

    expect(message).toMatch(/before ready\(\)/);
    expect(message).toMatch(/router/i);
    expect(message).toMatch(/await app\.ready\(\)/);
    expect(message).toMatch(/listen|serve|createHandler/);
  });

  it('does not throw once the application has booted', async () => {
    const app = createApp({ router: fakeRouter() });
    await app.ready();

    const handler = app.callback();
    expect(typeof handler).toBe('function');
    const ctx = createMockContext({ path: '/users' });
    await handler(ctx);
    expect(ctx.json).toHaveBeenCalledWith({ ok: true });
  });
});

describe('callback() before boot — an explicitly mounted router', () => {
  it('dispatches through a router mounted at the root', async () => {
    const app = createApp();
    app.route('/', fakeRouter());

    const handler = app.callback();
    const ctx = createMockContext({ path: '/users' });

    await handler(ctx);

    expect(ctx.json).toHaveBeenCalledWith({ ok: true });
  });

  it('dispatches through a router whose routes() were registered directly', async () => {
    const app = createApp();
    app.use(fakeRouter().routes());

    const handler = app.callback();
    const ctx = createMockContext({ path: '/users' });

    await handler(ctx);

    expect(ctx.json).toHaveBeenCalledWith({ ok: true });
  });

  it('serves middleware registered directly, with no router involved', async () => {
    const app = createApp();
    app.use(routeHandler);

    const handler = app.callback();
    const ctx = createMockContext();

    await handler(ctx);

    expect(ctx.json).toHaveBeenCalledWith({ ok: true });
  });
});
