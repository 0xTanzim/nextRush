import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { trace } from '../index';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

describe('AX trace across baked-mount, unbaked-mount, and root pipeline segments', () => {
  it('traces baked mounts (patterns hit/miss), unbaked mounts, error markers, and root routes cleanly', async () => {
    const rootRouter = createCompilableTestRouter();
    rootRouter.get('/root-ok', (ctx) => ctx.json({ root: true }));

    const bakedApi = createCompilableTestRouter();
    bakedApi.get('/ping', (ctx) => ctx.json({ api: 'baked' }));

    const unbakedStrict = createCompilableTestRouter({ caseSensitive: true });
    unbakedStrict.get('/Exact', (ctx) => ctx.json({ strict: true }));

    const app = createApp({ router: rootRouter });
    app.setErrorHandler((_err, ctx) => ctx.json({ err: true }, 500));
    app.use((_ctx, next) => next());
    app.route('/api', bakedApi);
    app.route('/Strict', unbakedStrict);

    const bakedHit = await trace(app, '/api/ping');
    expect(bakedHit.status).toBe(200);
    expect(bakedHit.hops.some((h) => h.name === 'router:/api' && h.stage === 'routing')).toBe(true);

    const strictHit = await trace(app, '/Strict/Exact');
    expect(strictHit.status).toBe(200);
    expect(strictHit.hops.some((h) => h.name === 'router:/Strict')).toBe(true);

    const rootHit = await trace(app, '/root-ok');
    expect(rootHit.status).toBe(200);
    expect(rootHit.hops.some((h) => h.stage === 'handler')).toBe(true);

    const missRes = await trace(app, '/api/missing');
    expect(missRes.status).toBe(404);
    expect(missRes.attribution?.category).toBe('ROUTING_404_405');
  });

  it('traces baked-mount segments with omitted patterns using prefix ownership', async () => {
    const rootRouter = createCompilableTestRouter();
    const bakedChild = createCompilableTestRouter();
    bakedChild.get('/items', (ctx) => ctx.json({ items: true }));
    rootRouter.mount('/v1', bakedChild as never);

    const app = createApp({ router: rootRouter });
    (app as unknown as { _segments: unknown[] })._segments.push({
      kind: 'baked-mount',
      prefixes: ['/v1'],
      mountPath: '/v1',
      router: bakedChild,
      applied: true,
      seq: 1,
    });

    const hit = await trace(app, '/v1/items');
    expect(hit.status).toBe(200);
    expect(hit.hops[0]?.name).toBe('router:/v1');

    const miss = await trace(app, '/other/path');
    expect(miss.status).toBe(404);
    expect(miss.hops).toHaveLength(0);
  });
});
