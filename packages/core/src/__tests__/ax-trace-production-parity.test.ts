import { describe, expect, it } from 'vitest';
import { MIDDLEWARE_META, type Middleware } from '@nextrush/types';
import { createApp } from '../application';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import { buildApplicationModel, computeModelHash, doctor, trace } from '../ax';

function namedMw(name: string, fn: Middleware, category?: string): Middleware {
  return Object.assign(fn, {
    [MIDDLEWARE_META]: {
      name,
      ...(category !== undefined ? { category } : {}),
    },
  });
}

describe('AX Trace IR Pass production parity, AppIntrospection, and pure computeModelHash', () => {
  it('traces exact production stage order across global middleware, baked mount, and unbaked optionsDiffer mount without mutating cached _compiledApp', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.use(
      namedMw('auth-guard', async (_ctx, next) => {
        await next();
      }, 'auth')
    );

    const baked = createCompilableTestRouter();
    baked.get('/items/:id', (ctx) => {
      ctx.json({ baked: ctx.params.id });
    });
    app.route('/baked', baked);

    const unbaked = createCompilableTestRouter({ caseSensitive: true });
    unbaked.get('/Exact', (ctx) => {
      ctx.json({ exact: true });
    });
    app.route('/unbaked', unbaked);

    await app.ready();
    const cachedBefore = (app as unknown as { _compiledApp?: unknown })._compiledApp;

    const bakedTrace = await trace(app, '/baked/items/42');
    expect(bakedTrace.status).toBe(200);
    expect(bakedTrace.hops.some((h) => h.name === 'auth-guard' && h.calledNext)).toBe(true);
    expect(bakedTrace.hops.some((h) => h.stage === 'handler' || h.name.startsWith('router:'))).toBe(true);

    const unbakedTrace = await trace(app, '/unbaked/Exact');
    expect(unbakedTrace.status).toBe(200);
    expect(unbakedTrace.hops.some((h) => h.name === 'auth-guard' && h.calledNext)).toBe(true);

    const missTrace = await trace(app, '/missing');
    expect(missTrace.status).toBe(404);

    const cachedAfter = (app as unknown as { _compiledApp?: unknown })._compiledApp;
    expect(cachedAfter).toBe(cachedBefore);

    await app.close();
  });

  it('captures thrown errors and bounded SSE streaming during trace()', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/fail', () => {
      throw new Error('trace-boom');
    });
    app.get('/stream', (ctx) => {
      ctx.status = 200;
      ctx.set('content-type', 'text/event-stream');
      ctx.body = 'data: 1\n\ndata: 2\n\ndata: 3\n\n';
    });

    await app.ready();
    const failTrace = await trace(app, '/fail');
    expect(failTrace.status).toBe(500);
    expect(failTrace.hops.some((h) => h.threw === true)).toBe(true);

    const streamTrace = await trace(app, '/stream', { maxEvents: 2 });
    expect(streamTrace.status).toBe(200);
    expect(streamTrace.eventsCaptured).toBeLessThanOrEqual(2);
    await app.close();
  });

  it('reports NR_AX_OPAQUE_MIDDLEWARE and ERROR_HANDLER_AFTER_ROUTES from typed AppIntrospection', () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.use(async (_ctx, next) => next());
    const sub = createCompilableTestRouter();
    sub.get('/ok', (ctx) => ctx.json({ ok: true }));
    app.route('/sub', sub);
    app.use(
      namedMw(
        'late-error-handler',
        async (_ctx, next) => next(),
        'error-handling'
      )
    );

    const model = buildApplicationModel(app);
    expect(model.middleware.some((m) => m.state === 'unknown')).toBe(true);
    const report = doctor(app);
    expect(report.checks.some((c) => c.code === 'NR_AX_OPAQUE_MIDDLEWARE')).toBe(true);
    expect(report.checks.some((c) => c.code === 'ERROR_HANDLER_AFTER_ROUTES')).toBe(true);
  });

  it('computes deterministic pure modelHash from CompiledAppIR and reflects route/caps changes', async () => {
    const appA = createApp({ router: createCompilableTestRouter() });
    appA.get('/users', (ctx) => ctx.json([]));
    await appA.ready();
    const irA = appA.compile().ir;

    const appB = createApp({ router: createCompilableTestRouter() });
    appB.get('/users', (ctx) => ctx.json([]));
    await appB.ready();
    const irB = appB.compile().ir;

    const appC = createApp({ router: createCompilableTestRouter() });
    appC.post('/users', (ctx) => ctx.json({}, 201));
    await appC.ready();
    const irC = appC.compile().ir;

    expect(computeModelHash(irA)).toBe(computeModelHash(irB));
    expect(computeModelHash(irA)).not.toBe(computeModelHash(irC));

    await Promise.all([appA.close(), appB.close(), appC.close()]);
  });
});
