import { appRequest } from './_shared/test-fetch';
import { describe, expect, it } from 'vitest';
import { INSPECT_PROVIDER, MIDDLEWARE_META } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import { createApp } from '../application';
import { createCompilableTestRouter, withCompileContract } from './_shared/compilable-test-router';

describe('Application cold AX ledger and appRequest(app, )', () => {
  it('records tagged and untagged middleware and declared vs opaque route mounts', () => {
    const app = createApp();

    const tagged: Middleware = (_ctx, next) => next();
    (tagged as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = {
      name: 'cors',
      category: 'security',
    };
    const untagged: Middleware = (_ctx, next) => next();

    const inspectableRouter = withCompileContract({
      routes: (): Middleware => (_ctx, next) => next(),
      [INSPECT_PROVIDER]: () => ({ routes: [] }),
    });
    const opaqueRouter = withCompileContract({
      routes: (): Middleware => (_ctx, next) => next(),
    });

    app.use(tagged, untagged);
    app.route('/api/v1/', inspectableRouter);
    app.route(['/legacy', '/legacy/'], opaqueRouter);

    const ledger = app[INSPECT_PROVIDER]();
    expect(ledger.middleware).toEqual([
      { name: 'cors', category: 'security', scope: 'global', state: 'declared', seq: 1 },
      { name: 'custom/unknown', scope: 'custom', state: 'unknown', seq: 2 },
    ]);
    expect(ledger.mounts).toHaveLength(2);
    expect(ledger.mounts[0]).toMatchObject({ prefix: '/api/v1', state: 'declared' });
    expect(ledger.mounts[1]).toMatchObject({ prefix: '/legacy', state: 'unknown' });
  });

  it('records name-only, full, and nameless middleware metadata arms', () => {
    const app = createApp();

    const nameOnly: Middleware = (_ctx, next) => next();
    (nameOnly as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = { name: 'auth' };
    const full: Middleware = (_ctx, next) => next();
    (full as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = {
      name: 'helmet',
      category: 'security',
      origin: { source: 'test' },
    };
    const nameless: Middleware = (_ctx, next) => next();
    (nameless as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = { category: 'security' };

    app.use(nameOnly, full, nameless);

    const ledger = app[INSPECT_PROVIDER]();
    expect(ledger.middleware).toEqual([
      { name: 'auth', scope: 'global', state: 'declared', seq: 1 },
      {
        name: 'helmet',
        category: 'security',
        scope: 'global',
        state: 'declared',
        origin: { source: 'test' },
        seq: 2,
      },
      { name: 'custom/unknown', scope: 'custom', state: 'unknown', seq: 3 },
    ]);
  });

  it('supports appRequest(app, ) with relative path, URL, Request, and streaming body', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      if (ctx.path === '/echo' && ctx.method === 'POST') {
        const text = await ctx.bodySource.text();
        ctx.send(`echo:${text}`, 200);
        return;
      }
      ctx.json({ path: ctx.path, method: ctx.method }, 200);
    });

    const r1 = await appRequest(app, '/hello?a=1');
    expect(r1.status).toBe(200);
    expect(await r1.json()).toEqual({ path: '/hello', method: 'GET' });

    const r2 = await appRequest(app, new URL('http://example.test/from-url'));
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual({ path: '/from-url', method: 'GET' });

    const r3 = await appRequest(app, new Request('http://localhost/from-req', { method: 'HEAD' }));
    expect(r3.status).toBe(200);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('streamed-chunk'));
        controller.close();
      },
    });
    const r4 = await appRequest(app, '/echo', {
      method: 'POST',
      body: stream,
      ...({ duplex: 'half' } as Record<string, unknown>),
    });
    expect(r4.status).toBe(200);
    expect(await r4.text()).toBe('echo:streamed-chunk');
  });

  it('excludes baked mounts, unbaked mounts, and boot root segments from middlewareCount', async () => {
    const rootRouter = createCompilableTestRouter();
    const bakedChild = createCompilableTestRouter();
    const unbakedChild = createCompilableTestRouter({ caseSensitive: true });

    const app = createApp({ router: rootRouter });
    app.use((_ctx, next) => next());
    app.route('/baked', bakedChild);
    app.route('/unbaked', unbakedChild);

    expect(app.middlewareCount).toBe(1);
    await app.ready();
    expect(app.middlewareCount).toBe(1);
  });
});
