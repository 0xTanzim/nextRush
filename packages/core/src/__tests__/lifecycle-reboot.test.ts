import { appFetch } from './_shared/test-fetch';
import { NextRushError } from '@nextrush/errors';
import { CLASS_REBIND_KEY, OBSERVE_HANDLE_KEY, ROUTES_OWNER_KEY, SECURITY_AUDIT } from '@nextrush/stage-meta';
import type { Extension, Router } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp, type Application } from '../application';
import { createRestartableApp } from '../restartable';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import { createMockContext } from './_shared/create-mock-context';

function fakeRouter(): Router {
  return createCompilableTestRouter();
}

function countingExtension(name: string, counter: { runs: number }): Extension {
  return {
    name,
    setup: ({ app }) => {
      app.use(async (_ctx, next) => {
        counter.runs += 1;
        await next();
      });
    },
  };
}

describe('reboot: close() then ready() must not accumulate middleware', () => {
  it('extension middleware runs exactly once per request across 4 reboot cycles', async () => {
    const app = createRestartableApp({ router: fakeRouter() });
    const baseline = app.middlewareCount;
    for (let cycle = 1; cycle <= 4; cycle++) {
      const counter = { runs: 0 };
      app.extend(countingExtension('counter', counter));
      await app.ready();
      expect(app.middlewareCount).toBe(baseline + 1);
      await app.callback()(createMockContext());
      expect(counter.runs).toBe(1);
      await app.close();
      expect(app.middlewareCount).toBe(baseline);
    }
  });

  it('keeps user-registered middleware in order and drops only boot-added entries', async () => {
    const order: string[] = [];
    const app = createRestartableApp({ router: fakeRouter() });
    app.use(async (_c, next) => {
      order.push('user-a');
      await next();
    });
    app.extend({
      name: 'mw',
      setup: ({ app: host }) => {
        host.use(async (_c, next) => {
          order.push('ext');
          await next();
        });
      },
    });
    app.use(async (_c, next) => {
      order.push('user-b');
      await next();
    });
    await app.ready();
    await app.callback()(createMockContext());
    expect(order).toEqual(['user-a', 'user-b', 'ext']);

    await app.close();
    order.length = 0;
    app.extend({ name: 'plain', setup: () => undefined });
    await app.ready();
    await app.callback()(createMockContext());
    expect(order).toEqual(['user-a', 'user-b']);
    expect(app.middlewareCount).toBe(2);
  });

  it('handles a router-less app whose extension adds middleware (no router pop to hide the leak)', async () => {
    const app = createRestartableApp();
    const counter = { runs: 0 };
    for (let cycle = 0; cycle < 3; cycle++) {
      app.extend(countingExtension('counter', counter));
      await app.ready();
      expect(app.middlewareCount).toBe(1);
      await app.close();
      expect(app.middlewareCount).toBe(0);
    }
  });

  it('close() before ready() leaves user middleware untouched', async () => {
    const app = createApp({ router: fakeRouter() });
    app.use(async (_c, next) => next());
    await app.close();
    expect(app.middlewareCount).toBe(1);
  });

  it('serves through app.fetch after reboot with a stable middleware count', async () => {
    const app = createRestartableApp({ router: fakeRouter() });
    const counter = { runs: 0 };
    app.get('/', (ctx) => ctx.json({ ok: true }));
    for (let cycle = 1; cycle <= 3; cycle++) {
      app.extend(countingExtension('counter', counter));
      const res = await appFetch(app, new Request('http://localhost/'));
      expect(res.status).toBe(200);
      expect(counter.runs).toBe(cycle);
      await app.close();
    }
  });
});

describe('failed boot rolls back everything the failed attempt added', () => {
  it('does not duplicate extension middleware when ready() is retried after a later extension throws', async () => {
    const app = createApp({ router: fakeRouter() });
    const counter = { runs: 0 };
    let failOnce = true;
    app.extend(countingExtension('first', counter));
    app.extend({
      name: 'flaky',
      setup: () => {
        if (failOnce) {
          failOnce = false;
          throw new Error('boom');
        }
      },
    });
    const baseline = app.middlewareCount;
    await expect(app.ready()).rejects.toThrow('boom');
    expect(app.middlewareCount).toBe(baseline);
    expect(app.isReady).toBe(false);

    await app.ready();
    expect(app.middlewareCount).toBe(baseline + 1);
    await app.callback()(createMockContext());
    expect(counter.runs).toBe(1);
  });

  it('truncates pipeline segments cleanly on failed boot so retry adds zero residual entries', async () => {
    const app = createApp({ router: fakeRouter() });
    app.use(async (_ctx, next) => next());
    let fail = true;
    app.extend({
      name: 'transient-stage-and-mount',
      setup: ({ app: host }) => {
        host.use(async (_ctx, next) => next());
        const child = createCompilableTestRouter({ strict: true });
        (host as unknown as Application).route('/ext', child);
        if (fail) {
          fail = false;
          throw new Error('rollback-check');
        }
      },
    });

    const segmentsBefore = (app as unknown as { _segments?: unknown[] })._segments;
    expect(Array.isArray(segmentsBefore)).toBe(true);
    const baselineLen = segmentsBefore!.length;

    await expect(app.ready()).rejects.toThrow('rollback-check');
    expect((app as unknown as { _segments: unknown[] })._segments.length).toBe(baselineLen);
    expect(app.middlewareCount).toBe(1);

    await app.ready();
    const afterRetry = (app as unknown as { _segments: { kind: string }[] })._segments;
    expect(afterRetry.filter((s) => s.kind === 'root')).toHaveLength(1);
    expect(app.middlewareCount).toBe(2);
  });

  it('rolls back baked extension mounts so a re-registering retry stays behind auth without route conflicts', async () => {
    const child = createCompilableTestRouter();
    child.get('/secret', (ctx) => ctx.json({ secret: true }));
    const app = createApp({ router: createCompilableTestRouter() });
    let fail = true;
    app.extend({
      name: 'auth-and-baked-mount',
      setup: ({ app: host }) => {
        host.use(async (ctx, next) => {
          if (ctx.headers['authorization'] === 'Bearer ok') {
            await next();
            return;
          }
          ctx.status = 401;
          ctx.json({ error: 'unauthorized' });
        });
        (host as unknown as Application).route('/admin', child as never);
        if (fail) {
          fail = false;
          throw new Error('boot-boom');
        }
      },
    });

    await expect(app.ready()).rejects.toThrow('boot-boom');
    await app.ready();

    const unauth = await appFetch(app, new Request('http://localhost/admin/secret'));
    expect(unauth.status).toBe(401);
    const authed = await appFetch(app, 
      new Request('http://localhost/admin/secret', { headers: { authorization: 'Bearer ok' } })
    );
    expect(authed.status).toBe(200);
    await expect(authed.json()).resolves.toEqual({ secret: true });
    await app.close();
  });

  it('never serves extension baked mounts after a flag-guarded retry that skips re-registration', async () => {
    const child = createCompilableTestRouter();
    child.get('/secret', (ctx) => ctx.json({ secret: true }));
    const app = createApp({ router: createCompilableTestRouter() });
    let registered = false;
    let fail = true;
    app.extend({
      name: 'auth-and-baked-mount-once',
      setup: ({ app: host }) => {
        if (!registered) {
          registered = true;
          host.use(async (ctx, next) => {
            if (ctx.headers['authorization'] === 'Bearer ok') {
              await next();
              return;
            }
            ctx.status = 401;
            ctx.json({ error: 'unauthorized' });
          });
          (host as unknown as Application).route('/admin', child as never);
        }
        if (fail) {
          fail = false;
          throw new Error('boot-boom');
        }
      },
    });

    await expect(app.ready()).rejects.toThrow('boot-boom');
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/admin/secret'));
    expect(res.status).toBe(404);
    await app.close();
  });

  it('poisons retry when a boot-applied baked mount must be rolled back after finalization', async () => {
    const child = createCompilableTestRouter();
    child.get('/secret', (ctx) => ctx.json({ secret: true }));
    const app = createApp({ router: createCompilableTestRouter(), env: 'production' });
    const auditMw = Object.assign(
      async (_ctx: unknown, next: () => Promise<void>) => next(),
      {
        [SECURITY_AUDIT]: () => ({ level: 'throw', message: 'audit-stop' }),
      }
    );
    app.extend({
      name: 'audit-and-baked-mount',
      setup: ({ app: host }) => {
        host.use(auditMw as never);
        (host as unknown as Application).route('/admin', child as never);
      },
    });

    await expect(app.ready()).rejects.toThrow(
      expect.objectContaining({ code: 'SECURITY_BOUNDARY_VIOLATION' })
    );

    let caught: unknown;
    try {
      await app.ready();
    } catch (err) {
      caught = err;
    }
    expect((caught as { code?: string } | undefined)?.code).toBe('NR_CORE_BOOT_ROLLBACK_RESIDUE');
  });

  it('poisons retry when an extension registers verb routes directly during a failing boot', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    let fail = true;
    app.extend({
      name: 'auth-and-verb',
      setup: ({ app: host }) => {
        host.use(async (ctx, next) => {
          if (ctx.headers['authorization'] === 'Bearer ok') {
            await next();
            return;
          }
          ctx.status = 401;
          ctx.json({ error: 'unauthorized' });
        });
        const verbHost = host as unknown as Application;
        verbHost.get('/secret', (ctx) => ctx.json({ secret: true }));
        if (fail) {
          fail = false;
          throw new Error('boot-boom');
        }
      },
    });

    await expect(app.ready()).rejects.toThrow('boot-boom');

    let caught: unknown;
    try {
      await app.ready();
    } catch (err) {
      caught = err;
    }
    expect((caught as { code?: string } | undefined)?.code).toBe('NR_CORE_BOOT_ROLLBACK_RESIDUE');
  });

  it('poisons a flag-guarded retry after a same-boot deferred mount conflicts with a direct route', async () => {
    const child = createCompilableTestRouter();
    child.get('/secret', (ctx) => ctx.json({ secret: 'child' }));
    const rootRouter = createCompilableTestRouter();
    const origMount = rootRouter.mount.bind(rootRouter);
    rootRouter.mount = (mountPath, subRouter) => {
      const existing = new Set(rootRouter.compileRoutes().map((r) => `${r.method} ${r.pattern}`));
      const prefixes = Array.isArray(mountPath) ? mountPath : [mountPath];
      for (const p of prefixes) {
        const normP = p === '/' ? '' : p;
        for (const r of subRouter.compileRoutes()) {
          const fullPattern = `${normP}${r.pattern === '/' && normP ? '' : r.pattern}` || '/';
          if (existing.has(`${r.method} ${fullPattern}`)) {
            const err = new Error(`Route conflict: ${r.method} ${fullPattern}`);
            (err as { code?: string }).code = 'NR_RTR_ROUTE_CONFLICT';
            throw err;
          }
        }
      }
      return origMount(mountPath, subRouter);
    };
    const app = createApp({ router: rootRouter });
    let registered = false;
    app.extend({
      name: 'mount-and-direct',
      setup: ({ app: host }) => {
        if (registered) return;
        registered = true;
        (host as unknown as Application).route('/admin', child as never);
        (host as unknown as Application).get('/admin/secret', (ctx) => ctx.json({ secret: 'direct' }));
      },
    });

    await expect(app.ready()).rejects.toThrow(
      expect.objectContaining({ code: 'NR_RTR_ROUTE_CONFLICT' })
    );

    let caught: unknown;
    try {
      await app.ready();
    } catch (err) {
      caught = err;
    }
    expect((caught as { code?: string } | undefined)?.code).toBe('NR_CORE_BOOT_ROLLBACK_RESIDUE');
  });

  it('poisons reboot after close() when the previous boot registered extension routes', async () => {
    const child = createCompilableTestRouter();
    child.get('/secret', (ctx) => ctx.json({ secret: true }));
    const app = createRestartableApp({ router: createCompilableTestRouter() });
    let registered = false;
    app.extend({
      name: 'auth-and-baked-mount-reboot',
      setup: ({ app: host }) => {
        if (registered) return;
        registered = true;
        host.use(async (ctx, next) => {
          if (ctx.headers['authorization'] === 'Bearer ok') {
            await next();
            return;
          }
          ctx.status = 401;
          ctx.json({ error: 'unauthorized' });
        });
        (host as unknown as Application).route('/admin', child as never);
      },
    });

    await app.ready();
    const before = await appFetch(app, new Request('http://localhost/admin/secret'));
    expect(before.status).toBe(401);

    await app.close();

    let caught: unknown;
    try {
      await app.ready();
    } catch (err) {
      caught = err;
    }
    expect((caught as { code?: string } | undefined)?.code).toBe('NR_CORE_BOOT_ROLLBACK_RESIDUE');
  });

  it('poisons reboot when close() races an in-flight setup() that registers routes after close()', async () => {
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const app = createRestartableApp({ router: createCompilableTestRouter() });
    app.extend({
      name: 'late-route-after-close',
      setup: async ({ app: host }) => {
        await gate;
        (host as unknown as Application).get('/secret', (ctx) => ctx.json({ secret: true }));
      },
    });

    const boot = app.ready();
    await new Promise((r) => setImmediate(r));
    const closing = app.close();
    releaseGate();

    await closing;
    await expect(boot).rejects.toMatchObject({ code: 'APP_CLOSED_DURING_BOOT' });

    let caught: unknown;
    try {
      await app.ready();
    } catch (err) {
      caught = err;
    }
    expect((caught as { code?: string } | undefined)?.code).toBe('NR_CORE_BOOT_ROLLBACK_RESIDUE');
  });

  it('rolls back decorations and middleware when the failing setup is async', async () => {
    const app = createApp();
    app.extend({
      name: 'deco',
      setup: async ({ decorate, app: host }) => {
        decorate('svc', { id: 1 });
        host.use(async (_c, next) => next());
      },
    });
    app.extend({
      name: 'fail',
      setup: async () => {
        await Promise.resolve();
        throw new Error('late failure');
      },
    });
    await expect(app.ready()).rejects.toThrow('late failure');
    expect(app.hasDecorator('svc')).toBe(false);
    expect('svc' in app).toBe(false);
    expect(app.middlewareCount).toBe(0);
  });

});

describe('close() racing an in-flight ready()', () => {
  it('does not leave the app booted after close() completes', async () => {
    const app = createApp({ router: fakeRouter() });
    let releaseSetup: () => void = () => undefined;
    app.extend({
      name: 'slow',
      setup: () =>
        new Promise<void>((resolve) => {
          releaseSetup = resolve;
        }),
    });
    const ready = app.ready();
    await Promise.resolve();
    const closing = app.close();
    releaseSetup();
    await expect(ready).rejects.toThrow(/closed/i);
    await closing;
    expect(app.isReady).toBe(false);
    expect(app.middlewareCount).toBe(0);
  });
});

describe('setTelemetryObserver lifecycle guard', () => {
  it('throws NextRushError with TELEMETRY_ALREADY_SEALED after start()', () => {
    const app = createApp();
    app.start();
    let caught: unknown;
    try {
      app.setTelemetryObserver({} as never);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NextRushError);
    expect(caught).toMatchObject({
      code: 'TELEMETRY_ALREADY_SEALED',
      status: 500,
      fix: expect.any(String),
    });
  });

  it('throws NextRushError with TELEMETRY_ALREADY_SEALED after ready()', async () => {
    const app = createApp();
    await app.ready();
    let caught: unknown;
    try {
      app.setTelemetryObserver({} as never);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NextRushError);
    expect(caught).toMatchObject({
      code: 'TELEMETRY_ALREADY_SEALED',
      status: 500,
      fix: expect.any(String),
    });
  });

  it('still accepts an observer before boot', () => {
    const app = createApp();
    const observer = {} as never;
    expect(app.setTelemetryObserver(observer)).toBe(app);
    expect((app as unknown as { _telemetryObserver?: unknown })._telemetryObserver).toBe(observer);
  });

  it('rejects nullish or non-object observer without mutating previously attached observer or capabilities', () => {
    const app = createApp();
    const handle = { id: 'handle-1' };
    const observer = {
      onRequestStart: () => ({}),
      onRequestEnd: () => undefined,
      [OBSERVE_HANDLE_KEY]: handle,
    } as never;
    app.setTelemetryObserver(observer);

    let caughtNull: unknown;
    try {
      app.setTelemetryObserver(null as never);
    } catch (err) {
      caughtNull = err;
    }
    expect(caughtNull).toBeInstanceOf(NextRushError);
    expect(caughtNull).toMatchObject({ code: 'TELEMETRY_INVALID_OBSERVER', status: 400 });
    expect(app.telemetryObserver).toBe(observer);
    expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBe(handle);

    let caughtUndefined: unknown;
    try {
      app.setTelemetryObserver(undefined as never);
    } catch (err) {
      caughtUndefined = err;
    }
    expect(caughtUndefined).toBeInstanceOf(NextRushError);
    expect(app.telemetryObserver).toBe(observer);
    expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBe(handle);
  });

  it('clears telemetryObserver and capabilities on close() so reboot and re-attach start cleanly', async () => {
    const app = createRestartableApp();
    const handle1 = { id: 'handle-1' };
    const obs1 = {
      onRequestStart: () => ({}),
      onRequestEnd: () => undefined,
      [OBSERVE_HANDLE_KEY]: handle1,
    } as never;
    app.setTelemetryObserver(obs1);
    await app.ready();

    expect(app.telemetryObserver).toBe(obs1);
    expect(app.introspect().telemetryAttached).toBe(true);
    expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBe(handle1);

    await app.close();

    expect(app.telemetryObserver).toBeUndefined();
    expect(app.introspect().telemetryAttached).toBe(false);
    expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBeUndefined();

    const handle2 = { id: 'handle-2' };
    const obs2 = {
      onRequestStart: () => ({}),
      onRequestEnd: () => undefined,
      [OBSERVE_HANDLE_KEY]: handle2,
    } as never;
    const mw2 = Object.assign(async (_ctx: unknown, next: () => Promise<void>) => {
      await next();
    }, { telemetryObserver: obs2 });
    app.use(mw2 as never);
    await app.ready();

    expect(app.telemetryObserver).toBe(obs2);
    expect(app.introspect().telemetryAttached).toBe(true);
    expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBe(handle2);

    await app.close();
    expect(app.telemetryObserver).toBeUndefined();
    expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBeUndefined();
  });
});

describe('mounted child router sealing from pipeline segments', () => {
  it('seals mounted child routers on successful boot, leaves them mutable after rolled-back boot, and carries no _mountLedger', async () => {
    const childOk = createCompilableTestRouter();
    childOk.get('/ping', (ctx) => ctx.json({ ok: true }));
    const okApp = createApp({ router: createCompilableTestRouter() });
    okApp.route('/ok', childOk as never);
    expect('_mountLedger' in okApp).toBe(false);
    expect('_mwLedger' in okApp).toBe(false);
    await okApp.ready();
    expect(() => childOk.get('/late', (ctx) => ctx.json({ late: true }))).toThrow(/sealed/i);
    await okApp.close();

    const childRolledBack = createCompilableTestRouter();
    childRolledBack.get('/ping', (ctx) => ctx.json({ ok: true }));
    const failingApp = createApp({ router: createCompilableTestRouter() });
    failingApp.route('/fail', childRolledBack as never);
    failingApp.extend({
      name: 'fail-boot',
      setup: () => {
        throw new Error('rollback-child');
      },
    });
    await expect(failingApp.ready()).rejects.toThrow('rollback-child');
    expect(() => childRolledBack.get('/after-rollback', (ctx) => ctx.json({ ok: true }))).not.toThrow();
  });

  it('does not double-boot when an extension synchronously calls app.ready() inside setup()', async () => {
    const app = createApp();
    let setupCalls = 0;
    let reentrantPromise: Promise<unknown> | undefined;
    app.extend({
      name: 'reentrant-ready',
      setup: async () => {
        setupCalls += 1;
        reentrantPromise = app.ready();
        await Promise.resolve();
      },
    });

    await app.ready();
    await reentrantPromise;
    expect(setupCalls).toBe(1);
    await app.close();
  });

  it('rejects extension registration while close() is draining before ready() so retirement never silently drops registrations', async () => {
    const app = createRestartableApp();
    let releaseClose!: () => void;
    const closeGate = new Promise<void>((resolve) => {
      releaseClose = resolve;
    });
    app.onClose(async () => {
      await closeGate;
    });

    const closing = app.close();
    expect(app.isDraining).toBe(true);
    expect(() =>
      app.extend({
        name: 'during-retire',
        setup: () => undefined,
      })
    ).toThrow(expect.objectContaining({ code: 'APP_FROZEN' }));

    releaseClose();
    await closing;
    expect(app.isDraining).toBe(false);

    // Post-close reboot still accepts new extensions cleanly.
    let bootedAfterClose = false;
    app.extend({
      name: 'after-retire',
      setup: () => {
        bootedAfterClose = true;
      },
    });
    await app.ready();
    expect(bootedAfterClose).toBe(true);
    await app.close();
  });

  it('settles an in-flight request while close() drains concurrently and permits clean reboot afterward', async () => {
    const app = createRestartableApp({ router: fakeRouter() });
    let releaseHandler!: () => void;
    const handlerGate = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });
    app.get('/slow', async (ctx) => {
      await handlerGate;
      ctx.json({ settled: true });
    });
    await app.ready();

    const inFlight = appFetch(app, new Request('http://localhost/slow'));
    const closing = app.close();
    releaseHandler();

    const [res, closeErrors] = await Promise.all([inFlight, closing]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ settled: true });
    expect(closeErrors).toEqual([]);

    await app.ready();
    const afterReboot = await appFetch(app, new Request('http://localhost/slow'));
    expect(afterReboot.status).toBe(200);
    await app.close();
  });

  it('rejects configuration mutations and callback compilation on a boot-residue poisoned app', async () => {
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const app = createRestartableApp({ router: createCompilableTestRouter() });
    app.extend({
      name: 'late-route-poison',
      setup: async ({ app: host }) => {
        await gate;
        (host as unknown as Application).get('/secret', (ctx) => ctx.json({ secret: true }));
      },
    });

    const boot = app.ready();
    await new Promise((r) => setImmediate(r));
    const closing = app.close();
    releaseGate();

    await closing;
    await expect(boot).rejects.toMatchObject({ code: 'APP_CLOSED_DURING_BOOT' });

    expect(() => app.use(async (_ctx, next) => next())).toThrow(
      expect.objectContaining({ code: 'NR_CORE_BOOT_ROLLBACK_RESIDUE' })
    );
    expect(() => app.callback()).toThrow(
      expect.objectContaining({ code: 'NR_CORE_BOOT_ROLLBACK_RESIDUE' })
    );
    expect(() => app.compileRunnerCallback()).toThrow(
      expect.objectContaining({ code: 'NR_CORE_BOOT_ROLLBACK_RESIDUE' })
    );
    expect(() => app.start()).toThrow(
      expect.objectContaining({ code: 'NR_CORE_BOOT_ROLLBACK_RESIDUE' })
    );
    let mounted = false;
    expect(() =>
      app.setTelemetryObserver({
        onRequestStart: () => ({}),
        onRequestEnd: () => {},
        mountEndpoints: () => {
          mounted = true;
        },
      })
    ).toThrow(expect.objectContaining({ code: 'NR_CORE_BOOT_ROLLBACK_RESIDUE' }));
    expect(mounted).toBe(false);
    expect(app.telemetryObserver).toBeUndefined();
  });

  it('rejects fetch() on a poisoned app with NR_CORE_BOOT_ROLLBACK_RESIDUE before touching router.compileRoutes()', async () => {
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const router = createCompilableTestRouter();
    const app = createRestartableApp({ router });
    app.extend({
      name: 'late-route-poison-fetch',
      setup: async ({ app: host }) => {
        await gate;
        (host as unknown as Application).get('/secret', (ctx) => ctx.json({ secret: true }));
      },
    });

    const boot = app.ready();
    await new Promise((r) => setImmediate(r));
    const closing = app.close();
    releaseGate();

    await closing;
    await expect(boot).rejects.toMatchObject({ code: 'APP_CLOSED_DURING_BOOT' });

    const origCompile = router.compileRoutes.bind(router);
    router.compileRoutes = () => {
      throw new Error('corrupt router compile should not mask poison error');
    };
    try {
      expect(() => appFetch(app, new Request('http://localhost/secret'))).toThrow(
        expect.objectContaining({ code: 'NR_CORE_BOOT_ROLLBACK_RESIDUE' })
      );
    } finally {
      router.compileRoutes = origCompile;
    }
  });

  it('preserves cached compiledApp when a frozen app rejects configuration mutation', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/ok', (ctx) => ctx.json({ ok: true }));
    await app.ready();
    const first = app.compile();
    expect(() => app.use(async (_ctx, next) => next())).toThrow(
      expect.objectContaining({ code: 'APP_FROZEN' })
    );
    expect(app.compile()).toBe(first);
    await app.close();
  });

  it('invalidates precompiledRootRoutes when CLASS_REBIND_KEY mutates routes during 0-extension boot', async () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router });
    let childSealed = false;
    const childRouter = {
      seal: () => {
        childSealed = true;
      },
      compileRoutes: () => [],
    };
    const ownerMw = Object.assign(async (_ctx: unknown, next: () => Promise<void>) => next(), {
      [ROUTES_OWNER_KEY]: childRouter,
    });
    (app as unknown as Record<symbol, () => void>)[CLASS_REBIND_KEY] = () => {
      app.get('/rebound', ownerMw as never, (ctx) => ctx.json({ ok: true }));
    };

    await app.ready();
    expect(childSealed).toBe(true);
    await app.close();
  });

  it('runs destroy() when the same extension is re-registered after close() and closed before ready()', async () => {
    const app = createRestartableApp();
    let destroyCount = 0;
    const ext = {
      name: 'reusable-ext',
      setup: () => {},
      destroy: () => {
        destroyCount += 1;
      },
    };

    app.extend(ext);
    await app.ready();
    await app.close();
    expect(destroyCount).toBe(1);

    app.extend(ext);
    await app.close();
    expect(destroyCount).toBe(2);
  });
});
