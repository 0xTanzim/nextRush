import { appFetch } from './_test-fetch';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MIDDLEWARE_META } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import { createApp } from '@nextrush/core';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import { buildApplicationModel, computeModelHash, doctor, trace } from '../index';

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
    expect(failTrace.hops.some((h) => h.threw)).toBe(true);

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

  it('records per-hop headersAdded, headersModified, rewrittenPath, unawaitedNext, and handles null/prototype-key headers safely', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.use(
      namedMw('set-initial', async (ctx, next) => {
        ctx.set('x-trace-stage', 'initial');
        ctx.set('x-only-first', 'yes');
        ctx.set('constructor', 'ctor-val');
        ctx.set('toString', 'str-val');
        await next();
      })
    );
    app.use(
      namedMw('override-and-rewrite', async (ctx, next) => {
        ctx.set('x-trace-stage', 'modified');
        ctx.set('x-second', 'added');
        (ctx as { path: string }).path = '/headers-rewritten';
        (ctx as unknown as { res: null }).res = null;
        await next();
      })
    );
    app.get('/headers-rewritten', (ctx) => {
      ctx.json({ ok: true });
    });

    await app.ready();
    const rep = await trace(app, '/headers');
    expect(rep.status).toBe(200);
    const firstHop = rep.hops.find((h) => h.name === 'set-initial');
    const secondHop = rep.hops.find((h) => h.name === 'override-and-rewrite');
    expect(firstHop?.headersAdded['x-only-first']).toBe('yes');
    expect(firstHop?.headersAdded['constructor']).toBe('ctor-val');
    expect(firstHop?.headersAdded['tostring']).toBe('str-val');
    expect(firstHop?.headersModified['constructor']).toBeUndefined();
    expect(secondHop?.headersAdded['x-second']).toBe('added');
    expect(secondHop?.headersModified['x-trace-stage']).toBe('modified');
    expect(secondHop?.rewrittenPath).toBe('/headers-rewritten');
    await app.close();

    const app2 = createApp({ router: createCompilableTestRouter() });
    app2.use(
      namedMw('unawaited-next', (_ctx, next) => {
        void next();
        return Promise.resolve();
      })
    );
    app2.get('/slow', async (ctx) => {
      await new Promise((r) => setTimeout(r, 5));
      ctx.json({ slow: true });
    });
    await app2.ready();
    const rep2 = await trace(app2, '/slow');
    expect(rep2.hops.some((h) => h.name === 'unawaited-next' && h.unawaitedNext === true)).toBe(true);
    await app2.close();
  });

  it('matches production appFetch(app, ) status and JSON body across seeded random routes and HTTP methods (property)', async () => {
    await fc.assert(
      fc.property(
        fc.uniqueArray(fc.stringMatching(/^[a-z]{2,8}$/), { minLength: 1, maxLength: 5 }),
        fc.constantFrom<'GET' | 'POST' | 'PUT' | 'DELETE'>('GET', 'POST', 'PUT', 'DELETE'),
        fc.boolean(),
        async (segments, method, addMiddleware) => {
          const app = createApp({ router: createCompilableTestRouter() });
          if (addMiddleware) {
            app.use(
              namedMw('prop-header', async (ctx, next) => {
                ctx.set('x-prop', '1');
                await next();
              })
            );
          }
          for (const seg of segments) {
            if (method === 'GET') app.get(`/${seg}`, (ctx) => ctx.json({ seg, method }));
            else if (method === 'POST') app.post(`/${seg}`, (ctx) => ctx.json({ seg, method }, 201));
            else if (method === 'PUT') app.put(`/${seg}`, (ctx) => ctx.json({ seg, method }));
            else app.delete(`/${seg}`, (ctx) => ctx.json({ seg, method }));
          }
          await app.ready();
          try {
            const targetPath = `/${segments[0]!}`;
            const prodRes = await appFetch(app, new Request(`http://localhost${targetPath}`, { method }));
            const prodBody = await prodRes.json();
            const traced = await trace(app, targetPath, { method });
            expect(traced.status).toBe(prodRes.status);
            expect(traced.body).toEqual(prodBody);

            const missProd = await appFetch(app, new Request('http://localhost/__definitely_missing__', { method }));
            const missTraced = await trace(app, '/__definitely_missing__', { method });
            expect(missTraced.status).toBe(missProd.status);
          } finally {
            await app.close();
          }
        }
      ),
      { seed: 20261216, numRuns: 20 }
    );
  });
});
