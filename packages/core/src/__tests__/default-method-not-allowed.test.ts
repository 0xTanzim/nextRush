import { describe, expect, it } from 'vitest';
import { createApp } from '../index.js';
import { createCompilableTestRouter } from './_shared/compilable-test-router.js';
import { createMockContext } from './_shared/create-mock-context.js';

describe('default 405 Method Not Allowed handling', () => {
  it('sets status 405 and Allow header when a route path exists for another method without allowedMethods()', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/items/:id', (ctx) => {
      ctx.json({ id: ctx.params.id });
    });

    const headers: Record<string, string> = {};
    const ctx = createMockContext({ method: 'DELETE', path: '/items/42' });
    ctx.set = (name: string, value: string) => {
      headers[name.toLowerCase()] = value;
      return ctx;
    };

    await app.ready();
    await app.compile().dispatch?.(ctx);

    expect(ctx.status).toBe(405);
    expect(headers['allow']).toContain('GET');
  });

  it('keeps status 404 when no route matches the path at all', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/items/:id', (ctx) => {
      ctx.json({ id: ctx.params.id });
    });

    const ctx = createMockContext({ method: 'GET', path: '/does-not-exist' });
    await app.ready();
    await app.compile().dispatch?.(ctx);

    expect(ctx.status).toBe(404);
  });

  it('leaves OPTIONS requests as 404 when no OPTIONS route exists', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/items/:id', (ctx) => {
      ctx.json({ id: ctx.params.id });
    });

    const ctx = createMockContext({ method: 'OPTIONS', path: '/items/42' });
    await app.ready();
    await app.compile().dispatch?.(ctx);

    expect(ctx.status).toBe(404);
  });
});
