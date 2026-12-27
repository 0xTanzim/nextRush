import { describe, expect, it } from 'vitest';
import type { Context } from '@nextrush/types';
import { createRouter } from '../index';

const noopNext = (): Promise<void> => Promise.resolve();

function createTestContext(method: string, path: string): Context {
  const ctx = {
    method,
    path,
    status: 200,
    params: {} as Record<string, string>,
    headers: {},
    query: {},
    state: {},
    responded: false,
    body: undefined as unknown,
    responseBody: undefined as unknown,
    json(data: unknown, status?: number) {
      if (status !== undefined) ctx.status = status;
      ctx.responseBody = data;
      ctx.responded = true;
    },
    set: () => undefined,
  };
  return ctx as unknown as Context;
}

describe('multi-router status isolation after route miss', () => {
  it('restores status 200 when a second router matches after an earlier router missed', async () => {
    const first = createRouter();
    first.get('/health', (ctx) => {
      ctx.json({ ok: true });
    });

    const second = createRouter();
    second.get('/api/items', (ctx) => {
      ctx.json({ items: [1, 2] });
    });

    const mw1 = first.routes();
    const mw2 = second.routes();

    const ctx = createTestContext('GET', '/api/items');
    await mw1(ctx, () => Promise.resolve(mw2(ctx, noopNext)));

    expect(ctx.status).toBe(200);
    expect((ctx as unknown as { responseBody: unknown }).responseBody).toEqual({ items: [1, 2] });
  });

  it('keeps status 404 when neither router matches and lets allowedMethods respond 405', async () => {
    const first = createRouter();
    first.get('/health', (ctx) => {
      ctx.json({ ok: true });
    });

    const second = createRouter();
    second.post('/api/items', (ctx) => {
      ctx.json({ created: true }, 201);
    });

    const mw1 = first.routes();
    const mw2 = second.routes();
    const allow2 = second.allowedMethods();

    const missCtx = createTestContext('GET', '/nonexistent');
    await mw1(missCtx, () => Promise.resolve(mw2(missCtx, noopNext)));
    expect(missCtx.status).toBe(404);

    const wrongMethodCtx = createTestContext('GET', '/api/items');
    await mw1(wrongMethodCtx, () =>
      Promise.resolve(mw2(wrongMethodCtx, () => Promise.resolve(allow2(wrongMethodCtx, noopNext))))
    );
    expect(wrongMethodCtx.status).toBe(405);
  });

  it('preserves explicit user-set 404 status before a matched router runs', async () => {
    const router = createRouter();
    router.get('/custom', (ctx) => {
      ctx.json({ custom: true });
    });

    const ctx = createTestContext('GET', '/custom');
    ctx.status = 404;

    await router.routes()(ctx, noopNext);
    expect(ctx.status).toBe(404);
  });
});
