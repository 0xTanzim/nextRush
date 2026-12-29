import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { registerCompiler } from '../compiler/index';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

registerCompiler();

describe('Application.callback() synchronous resolution fast path', () => {
  it('returns RESOLVED_PROMISE directly when the dispatch settles synchronously', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.status = 200;
    });
    await app.ready();

    const cb = app.callback();
    const ctx = {
      status: 200,
      responded: false,
      headers: {},
      state: {},
      params: {},
    } as never;

    const res = cb(ctx);
    expect(res).toBe(RESOLVED_PROMISE);
  });

  it('exposes syncDispatchSafe strictly on CompiledApp and removes Application.syncDispatchSafe', async () => {
    const pureApp = createApp({ router: createCompilableTestRouter() });
    pureApp.get('/ping', (ctx) => ctx.json({ ok: true }));
    await pureApp.ready();
    expect('syncDispatchSafe' in pureApp).toBe(false);
    expect(pureApp.compile().syncDispatchSafe).toBe(true);

    const routerlessApp = createApp();
    await routerlessApp.ready();
    expect(routerlessApp.compile().syncDispatchSafe).toBe(false);

    const globalMwApp = createApp({ router: createCompilableTestRouter() });
    globalMwApp.use(async (_ctx, next) => next());
    globalMwApp.get('/ping', (ctx) => ctx.json({ ok: true }));
    await globalMwApp.ready();
    expect(globalMwApp.compile().syncDispatchSafe).toBe(false);

    const bakedMountPreStageApp = createApp({ router: createCompilableTestRouter() });
    bakedMountPreStageApp.use(async (_ctx, next) => next());
    const child = createCompilableTestRouter();
    bakedMountPreStageApp.route('/sub', child);
    await bakedMountPreStageApp.ready();
    expect(bakedMountPreStageApp.compile().syncDispatchSafe).toBe(false);

    const unbakedApp = createApp({ router: createCompilableTestRouter({ caseSensitive: false }) });
    unbakedApp.get('/ping', (ctx) => ctx.json({ ok: true }));
    unbakedApp.route('/strict', createCompilableTestRouter({ caseSensitive: true }));
    await unbakedApp.ready();
    expect(unbakedApp.compile().syncDispatchSafe).toBe(false);

    const telemetryApp = createApp({
      router: createCompilableTestRouter(),
      telemetry: {
        onRequestStart: () => undefined,
        onRequestEnd: () => undefined,
      },
    });
    telemetryApp.get('/ping', (ctx) => ctx.json({ ok: true }));
    await telemetryApp.ready();
    expect(telemetryApp.compile().syncDispatchSafe).toBe(false);
  });
});
