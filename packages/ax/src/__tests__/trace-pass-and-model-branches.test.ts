import { appFetch } from './_test-fetch';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { batch, context, doctor, explain, inspect, inspectCompiledIR, trace, tree } from '../index.js';
import { createAxTracePass } from '../trace-pass.js';
import { CURRENT_IR_SCHEMA_VERSION, DOCTOR_PROVIDER, ROUTE_METADATA, StageKind } from '@nextrush/stage-meta';
import type { Middleware, StageIR } from '@nextrush/types';
import type { TraceHop } from '../types.js';
import { computeModelHash } from '../model-hash.js';
import { createCompilableTestRouter } from './_shared/compilable-test-router.js';

describe('@nextrush/ax trace-pass, explain, and doctor branch coverage', () => {
  it('traces sync/async return values, header mutations, path rewrites, errors, and unawaited next()', async () => {
    const app = createApp({ router: createCompilableTestRouter() });

    app.use(async (ctx, next) => {
      ctx.set('x-trace-hdr', 'initial');
      if (ctx.query.rewrite === '1') {
        (ctx as { path: string }).path = '/rewritten';
      }
      if (ctx.query.unawaited === '1') {
        void next();
        ctx.json({ fast: true }, 202);
        return;
      }
      await next();
    });

    app.get('/sync-return', ((ctx: { set: (k: string, v: string) => void }) => {
      ctx.set('x-trace-hdr', 'updated');
      ctx.set('x-added', 'yes');
      return { ok: 'sync' };
    }) as never);

    app.get('/async-return', (async () => ({ ok: 'async' })) as never);

    app.get('/rewritten', (ctx) => {
      ctx.json({ rewritten: true });
    });

    app.get('/sync-throw', () => {
      throw new Error('sync boom');
    });

    app.get('/async-throw', async () => {
      throw new Error('async boom');
    });

    const syncRes = await trace(app, '/sync-return');
    expect(syncRes.status).toBe(200);
    expect(syncRes.hops.some((h) => 'x-added' in h.headersAdded)).toBe(true);
    expect(syncRes.hops.some((h) => 'x-trace-hdr' in h.headersModified)).toBe(true);

    const asyncRes = await trace(app, '/async-return');
    expect(asyncRes.status).toBe(200);

    const rewriteRes = await trace(app, '/sync-return?rewrite=1');
    expect(rewriteRes.hops.some((h) => h.rewrittenPath === '/rewritten')).toBe(true);

    const unawaitedRes = await trace(app, '/sync-return?unawaited=1');
    expect(unawaitedRes.status).toBe(200);

    const syncErr = await trace(app, '/sync-throw');
    expect(syncErr.status).toBe(500);
    expect(syncErr.hops.some((h) => h.threw)).toBe(true);

    const asyncErr = await trace(app, '/async-throw');
    expect(asyncErr.status).toBe(500);
    expect(asyncErr.hops.some((h) => h.threw)).toBe(true);

    const hops: TraceHop[] = [];
    const pass = createAxTracePass({ onStageEnd: (h) => hops.push(h) });
    expect(pass.name).toBe('ax-trace');

    const rawStage: StageIR = {
      kind: StageKind.HANDLER,
      name: 'raw',
      fn: async () => {},
    };
    let wrappedStageFn: Middleware = rawStage.fn;
    pass.observe(
      {
        observeAllStages(wrapperFn: (fn: Middleware, stage: StageIR, oid: number, route: undefined) => Middleware) {
          wrappedStageFn = wrapperFn(rawStage.fn, rawStage, 1, undefined);
          return this;
        },
      } as never,
      {
        app: {},
        stackStages: { guardPreStages: [], rootPreStages: [], postStages: [], fallbackStages: [] },
        routeCount: 1,
      }
    );
    await wrappedStageFn({
      method: 'GET',
      path: '/raw',
      status: 200,
      responded: false,
      res: { getHeaders: () => ({ 'x-arr': ['a', 1, null], 'x-num': 42, 'x-skip': undefined, 'x-obj': {} }) },
    } as never, async () => {});
    await wrappedStageFn({
      method: 'GET',
      path: '/raw',
      status: 200,
      responded: false,
      _cold: [0, 0, 0, 0, 0, { contentType: 'text/plain', extraHeaders: () => [['x-k', ['v1', 'v2']], ['x-s', 'one']] }],
    } as never, async () => {});
    await wrappedStageFn({
      method: 'GET',
      path: '/raw',
      status: 200,
      responded: false,
      _cold: [0, 0, 0, 0, 0, undefined, 0, 0, 0, 0, 0, 0, 0, new Headers({ 'x-fast': 'yes' })],
    } as never, async () => {});
    expect(hops.length).toBe(3);
  });

  it('covers explain() with URL fragments/methods and doctor() diagnostics', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/users/:id', (ctx) => ctx.json({ id: ctx.params.id }));
    app.post('/users', (ctx) => ctx.json({ created: true }, 201));

    const found = explain(app, 'GET', 'http://localhost/users/42?tab=1#top');
    expect(found.matched).toBe(true);

    const wrongMethod = explain(app, 'DELETE', '/users/42');
    expect(wrongMethod.matched).toBe(false);

    const notFound = explain(app, 'GET', '/missing/path');
    expect(notFound.matched).toBe(false);

    const doc = doctor(app);
    expect(Array.isArray(doc.checks)).toBe(true);

    const m = inspect(app);
    expect(m.routes?.length).toBe(2);

    const batchRes = await batch(app, [
      { method: 'GET', path: '/users/42', expect: { status: 200 } },
      { method: 'GET', path: '/missing', expect: { status: 404 } },
      {
        method: 'POST',
        path: '/users',
        body: { name: 'Ada' },
        headers: { 'x-req': '1' },
        expect: { status: 201, body: { created: true } },
      },
    ]);
    expect(batchRes.ok).toBe(true);
    expect(batchRes.steps.length).toBe(3);

    const badBatch = await batch(app, [
      { method: 'GET', path: '/users/42', expect: { status: 500 } },
    ]);
    expect(badBatch.ok).toBe(false);

    const appMeta = createApp({ router: createCompilableTestRouter({ caseSensitive: false, strict: false }) });
    appMeta.use((_ctx, next) => next());
    const metaHandler = Object.assign((ctx: { params: Record<string, string>; json: (v: unknown) => void }) => ctx.json({ id: ctx.params.id }), {
      [ROUTE_METADATA]: {
        summary: 'Get item',
        tags: ['items'],
        deprecated: true,
        auth: { required: true },
        rateLimit: { max: 10 },
      },
    });
    appMeta.get('/items/:id', metaHandler as never);
    appMeta.post('/items', (ctx) => ctx.json({ ok: true }, 201));
    appMeta.setErrorHandler(() => {});
    const metaModel = inspect(appMeta, { include: ['routes', 'middleware', 'di', 'extensions'] as never });
    expect(metaModel.routes?.length).toBe(2);
    const treeOut = tree(appMeta);
    expect(treeOut).toBeDefined();
    const ctxOut = context(appMeta, { method: 'GET', route: '/items/42' });
    expect(ctxOut).toBeDefined();
    const expParam = explain(appMeta, 'GET', '/items/42');
    expect(expParam.matched).toBe(true);
    const expRoot = explain(appMeta, 'GET', '/');
    expect(expRoot.matched).toBe(false);
    const expPost = explain(appMeta, 'POST', '/items');
    expect(expPost.matched).toBe(true);
    const traceParam = await trace(appMeta, '/items/99', { method: 'GET', headers: { 'x-test': '1' } });
    expect(traceParam.status).toBe(200);
    const badHeaderBatch = await batch(appMeta, [
      { method: 'GET', path: '/items/99', expect: { status: 200, headers: { 'x-missing': 'nope' } } },
      { method: 'POST', path: '/items', body: { ok: true }, expect: { status: 201, body: { ok: false } } },
    ]);
    expect(badHeaderBatch.ok).toBe(false);
    const tracePost = await trace(appMeta, '/items?q=1', { method: 'POST', body: '{"a":1}' });
    expect(tracePost.status).toBe(201);
    const metaDoc = doctor(appMeta);
    expect(Array.isArray(metaDoc.checks)).toBe(true);
    const h1 = computeModelHash({
      irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      hasTelemetry: true,
      strict: true,
      caseSensitive: true,
      routes: [{ method: 'GET', pattern: '/a', caps: 0, executionTier: 'compiled', autoHead: true }],
    } as never);
    const h2 = computeModelHash({
      irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      hasTelemetry: false,
      strict: false,
      caseSensitive: false,
      routes: [{ method: 'GET', pattern: '/a', caps: 0, executionTier: 'compiled', autoHead: false }],
    } as never);
    expect(h1).not.toBe(h2);
    (appMeta as unknown as Record<symbol, () => unknown>)[DOCTOR_PROVIDER] = () => {
      throw new Error('doctor hook fail');
    };
    const compiledView = inspectCompiledIR(appMeta);
    expect(compiledView.routes.length).toBe(3);
    expect(explain(appMeta, 'HEAD', '/items/42').matched).toBe(true);
    expect(explain(appMeta, 'DELETE', '/missing').matched).toBe(false);
    expect(explain(appMeta, 'PATCH', '/items/42').matched).toBe(false);
    expect(context(appMeta, { method: 'POST', route: '/items' })).toBeDefined();
    expect(context(appMeta, { method: 'GET', route: '/missing' })).toBeDefined();
    const h3 = computeModelHash({
      irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      hasTelemetry: true,
      strict: false,
      caseSensitive: true,
      routes: [],
    } as never);
    expect(h3).not.toBe(h1);
    const textMismatch = await batch(appMeta, [
      { method: 'GET', path: '/items/99', expect: { status: 200, body: { id: '99' }, headers: { 'content-type': 'application/json' } } },
    ]);
    expect(textMismatch.ok).toBe(true);
    const throwingDoc = doctor(appMeta);
    expect(Array.isArray(throwingDoc.checks)).toBe(true);
    expect(doctor(appMeta, { format: 'json' } as never)).toBeDefined();
    const filteredInspect = inspect(appMeta, {
      method: 'GET',
      prefix: '/items',
      include: ['routes', 'checks', 'mounts', 'middleware', 'extensions', 'di'],
    });
    expect(filteredInspect.routes?.length).toBeGreaterThanOrEqual(1);
    const filteredTree = tree(appMeta, { method: 'GET', prefix: '/items' });
    expect(filteredTree.routes.length).toBeGreaterThanOrEqual(1);
    const filteredCtx = context(appMeta, { method: 'GET', prefix: '/items', maxRoutes: 1, maxTokens: 500 } as never);
    expect(filteredCtx).toBeDefined();
  });

  it('preserves security capabilities when createAxTracePass wraps a cors-capability middleware during compile', async () => {
    const { StageEffects, tagSecurityCapabilities, tagStageEffects } = await import('@nextrush/stage-meta');
    const corsMw = tagSecurityCapabilities(
      tagStageEffects(async (ctx, next) => {
        ctx.set('access-control-allow-origin', 'https://app.example');
        await next();
      }, StageEffects.HARDENS_HTTP),
      ['cors'],
    );
    const app = createApp({ router: createCompilableTestRouter() });
    app.use(corsMw);
    app.get('/hello', (ctx) => ctx.json({ ok: true }));
    const hops: TraceHop[] = [];
    app.addPlanObserver(createAxTracePass({ onStageEnd: (h) => hops.push(h) }));

    await app.ready();
    const compiled = app.compile();
    const res = await appFetch(app, 
      new Request('http://localhost/hello', { headers: { origin: 'https://app.example' } }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example');
    const corsStage = compiled.ir.routes[0]?.stages.find((s) => s.securityCapabilities?.includes('cors'));
    expect(corsStage).toBeDefined();
    expect(hops.length).toBeGreaterThan(0);
  });

  it('redacts sensitive headers in trace hops by default and reveals them only with showSecrets: true', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.use(async (ctx, next) => {
      ctx.set('Set-Cookie', 'session=super-secret-token; HttpOnly');
      ctx.set('Authorization', 'Bearer top-secret');
      ctx.set('X-Api-Key', 'sk_live_123');
      ctx.set('X-Request-Id', 'req-1');
      await next();
    });
    app.get('/secret-hops', (ctx) => {
      ctx.set('X-Api-Key', 'sk_live_rotated');
      ctx.json({ ok: true });
    });

    const redacted = await trace(app, '/secret-hops');
    const serializedRedacted = JSON.stringify(redacted);
    expect(redacted.secretsRedacted).toBe(true);
    expect(serializedRedacted).not.toContain('super-secret-token');
    expect(serializedRedacted).not.toContain('top-secret');
    expect(serializedRedacted).not.toContain('sk_live_123');
    expect(serializedRedacted).not.toContain('sk_live_rotated');
    expect(redacted.hops.some((h) => h.headersAdded['set-cookie'] === '[REDACTED]')).toBe(true);
    expect(redacted.hops.some((h) => h.headersAdded['authorization'] === '[REDACTED]')).toBe(true);
    expect(redacted.hops.some((h) => h.headersAdded['x-api-key'] === '[REDACTED]')).toBe(true);
    expect(redacted.hops.some((h) => h.headersModified['x-api-key'] === '[REDACTED]')).toBe(true);
    expect(redacted.hops.some((h) => h.headersAdded['x-request-id'] === 'req-1')).toBe(true);

    const revealed = await trace(app, '/secret-hops', { showSecrets: true });
    expect(revealed.secretsRedacted).toBe(false);
    expect(revealed.hops.some((h) => h.headersAdded['set-cookie'] === 'session=super-secret-token; HttpOnly')).toBe(true);
    expect(revealed.hops.some((h) => h.headersAdded['authorization'] === 'Bearer top-secret')).toBe(true);
    expect(revealed.hops.some((h) => h.headersAdded['x-api-key'] === 'sk_live_rotated')).toBe(true);
    expect(revealed.hops.some((h) => h.headersModified['x-api-key'] === 'sk_live_rotated')).toBe(true);
    expect(revealed.hops.some((h) => h.headersAdded['x-request-id'] === 'req-1')).toBe(true);

    const directHops: TraceHop[] = [];
    const directPass = createAxTracePass({ onStageEnd: (h) => directHops.push(h) });
    let directHeaders: Record<string, string> = { authorization: 'Bearer initial-token' };
    const stage: StageIR = {
      kind: StageKind.HANDLER,
      name: 'direct-secret',
      fn: async () => {
        directHeaders = {
          'set-cookie': 'session=s3cr3t-direct-cookie',
          authorization: 'Bearer direct-token',
          'x-api-key': 'sk_direct_1',
          'x-request-id': 'req-direct',
        };
      },
    };
    let wrapped: Middleware = stage.fn;
    directPass.observe(
      {
        observeAllStages(wrapperFn: (fn: Middleware, s: StageIR, oid: number, route: undefined) => Middleware) {
          wrapped = wrapperFn(stage.fn, stage, 1, undefined);
          return this;
        },
      } as never,
      {
        app: {},
        stackStages: { guardPreStages: [], rootPreStages: [], postStages: [], fallbackStages: [] },
        routeCount: 1,
      },
    );
    await wrapped(
      {
        method: 'GET',
        path: '/direct',
        status: 200,
        responded: false,
        res: { getHeaders: () => directHeaders },
      } as never,
      async () => {},
    );
    expect(directHops[0]?.headersAdded['set-cookie']).toBe('[REDACTED]');
    expect(directHops[0]?.headersModified['authorization']).toBe('[REDACTED]');
    expect(directHops[0]?.headersAdded['x-api-key']).toBe('[REDACTED]');
    expect(directHops[0]?.headersAdded['x-request-id']).toBe('req-direct');
    expect(JSON.stringify(directHops)).not.toContain('s3cr3t-direct-cookie');
    expect(JSON.stringify(directHops)).not.toContain('direct-token');
    expect(JSON.stringify(directHops)).not.toContain('sk_direct_1');
  });
});
