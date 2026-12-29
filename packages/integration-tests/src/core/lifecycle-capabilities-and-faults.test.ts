import { appFetch } from '../_test-fetch';
import { createRouter, endpoint } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import type { Extension } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { createApp, type Application, type CapabilityRegistry } from '@nextrush/core';
import { createRestartableApp } from '@nextrush/core/restartable';

function errorCode(err: unknown): string | undefined {
  return err !== null && typeof err === 'object' && 'code' in err
    ? String((err as { code?: unknown }).code)
    : undefined;
}

describe('application capabilities registry', () => {
  it('stores typed per-app handles by string and symbol keys without cross-app leakage', () => {
    const appA = createApp();
    const appB = createApp();
    const sym = Symbol('telemetry');

    const capsA: CapabilityRegistry = appA.capabilities;
    const capsB: CapabilityRegistry = appB.capabilities;

    expect(capsA).toBeDefined();
    expect(Object.isFrozen(capsA)).toBe(true);
    expect(capsA.has('plugin')).toBe(false);
    expect(capsA.get('plugin')).toBeUndefined();

    capsA.set('plugin', { enabled: true });
    capsA.set(sym, { exporter: 'otlp' });

    expect(capsA.has('plugin')).toBe(true);
    expect(capsA.get<{ enabled: boolean }>('plugin')).toEqual({ enabled: true });
    expect(capsA.get<{ exporter: string }>(sym)).toEqual({ exporter: 'otlp' });
    expect(capsB.has('plugin')).toBe(false);
    expect(capsB.has(sym)).toBe(false);

    expect(capsA.delete('plugin')).toBe(true);
    expect(capsA.delete('plugin')).toBe(false);
    expect(capsA.has('plugin')).toBe(false);
    expect(capsA.has(sym)).toBe(true);

    capsA.clear();
    expect(capsA.has(sym)).toBe(false);
  });
});

describe('application lifecycleEpoch', () => {
  it('increments monotonically on every ready() and close() state transition', async () => {
    const app = createRestartableApp();

    expect(app.lifecycleEpoch).toBe(0);

    await app.ready();
    expect(app.lifecycleEpoch).toBe(1);

    await app.ready();
    expect(app.lifecycleEpoch).toBe(1);

    await app.close();
    expect(app.lifecycleEpoch).toBe(2);

    await app.ready();
    expect(app.lifecycleEpoch).toBe(3);

    await app.close();
    expect(app.lifecycleEpoch).toBe(4);
  });
});

describe('fetch runner disposal on shutdown', () => {
  it('disposes toFetchHandler runner on close() across reboot cycles', async () => {
    const app = createRestartableApp({ router: createRouter() });
    app.get('/ping', (ctx) => ctx.json({ ok: true }));
    const runner = toFetchHandler(app) as ReturnType<typeof toFetchHandler> & {
      dispose?: () => void;
    };
    expect(typeof runner.dispose).toBe('function');
    const disposeSpy = vi.spyOn(runner, 'dispose');

    for (let cycle = 1; cycle <= 3; cycle++) {
      const res = await runner(new Request('http://localhost/ping'));
      expect(res.status).toBe(200);

      const errors = await app.close();
      expect(errors).toEqual([]);
      expect(disposeSpy).toHaveBeenCalledTimes(cycle);
    }
  });

  it('handles a toFetchHandler request invoked concurrently during async close() teardown cleanly', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/ping', (ctx) => ctx.json({ ok: true }));
    await app.ready();

    let releaseTeardown!: () => void;
    const teardownGate = new Promise<void>((resolve) => {
      releaseTeardown = resolve;
    });
    app.onClose(async () => {
      await teardownGate;
    });

    const closing = app.close();
    const lateRunner = toFetchHandler(app) as ReturnType<typeof toFetchHandler> & {
      dispose?: () => void;
    };
    const concurrentFetch = lateRunner(new Request('http://localhost/ping'));

    releaseTeardown();
    const [res, closeErrors] = await Promise.all([concurrentFetch, closing]);
    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(closeErrors).toEqual([]);
    expect(() => lateRunner.dispose?.()).not.toThrow();
  });

  it('isolates a throwing fetchRunner.dispose() into close() errors without wedging shutdown', async () => {
    const app = createRestartableApp({ router: createRouter() });
    app.get('/ping', (ctx) => ctx.json({ ok: true }));
    const runner = toFetchHandler(app) as ReturnType<typeof toFetchHandler> & {
      dispose?: () => void;
    };
    await runner(new Request('http://localhost/ping'));

    const internal = app as unknown as {
      _closePromise: Promise<Error[]> | null;
      _bootInProgress: boolean;
    };
    const disposeSpy = vi.spyOn(runner, 'dispose').mockImplementation(() => {
      throw new Error('runner-dispose-boom');
    });

    const errors = await app.close();
    expect(errors.map((e) => e.message)).toContain('runner-dispose-boom');
    expect(internal._closePromise).toBeNull();
    expect(internal._bootInProgress).toBe(false);
    expect(app.isDraining).toBe(false);

    disposeSpy.mockRestore();
    await app.ready();
    expect(app.isReady).toBe(true);
    await app.close();
  });

  it('finishes shutdown state reset even when a custom logger.error throws during finally', async () => {
    const app = createApp({
      router: createRouter(),
      logger: {
        info: () => undefined,
        warn: () => undefined,
        error: () => {
          throw new Error('logger-error-boom');
        },
        debug: () => undefined,
      },
    });
    app.get('/ping', (ctx) => ctx.json({ ok: true }));
    const runner = toFetchHandler(app) as ReturnType<typeof toFetchHandler> & {
      dispose?: () => void;
    };
    await runner(new Request('http://localhost/ping'));

    const internal = app as unknown as {
      _closePromise: Promise<Error[]> | null;
      _bootInProgress: boolean;
    };
    vi.spyOn(runner, 'dispose').mockImplementation(() => {
      throw new Error('runner-dispose-boom');
    });

    const errors = await app.close();
    expect(errors.map((e) => e.message)).toContain('runner-dispose-boom');
    expect(internal._closePromise).toBeNull();
    expect(internal._bootInProgress).toBe(false);
    expect(app.isDraining).toBe(false);
    expect(app.isReady).toBe(false);
  });
});

describe('shutdown and boot wedge prevention', () => {
  it('clears _closePromise when shutdown rejects so subsequent ready() never spins', async () => {
    let throwOnFirstInfo = true;
    const app = createRestartableApp({
      logger: {
        info: () => {
          if (throwOnFirstInfo) {
            throwOnFirstInfo = false;
            throw new Error('logger-info-boom');
          }
        },
        warn: () => undefined,
        error: () => undefined,
        debug: () => undefined,
      },
    });
    await app.ready();

    await expect(app.close()).rejects.toThrow('logger-info-boom');

    const internal = app as unknown as {
      _closePromise: Promise<Error[]> | null;
      _bootInProgress: boolean;
    };
    expect(internal._closePromise).toBeNull();

    const readyOutcome = await Promise.race([
      app.ready().then(() => 'booted'),
      new Promise<string>((resolve) => setTimeout(() => resolve('wedged'), 150)),
    ]);
    expect(readyOutcome).toBe('booted');
    expect(internal._bootInProgress).toBe(false);
    await app.close();
  });

  it('clears _bootInProgress in finally when boot rejects unexpectedly', async () => {
    const app = createApp();
    app.extend({
      name: 'boom',
      setup: () => {
        throw new Error('unexpected-boot-boom');
      },
    });

    await expect(app.ready()).rejects.toThrow('unexpected-boot-boom');

    const internal = app as unknown as { _bootInProgress: boolean };
    expect(internal._bootInProgress).toBe(false);
  });

  it('does not hang ready() if a pre-existing _closePromise rejects without clearing itself', async () => {
    const app = createApp();
    const internal = app as unknown as { _closePromise: Promise<Error[]> | null };
    const stuck = Promise.reject(new Error('stuck-close'));
    stuck.catch(() => undefined);
    internal._closePromise = stuck;

    const readyOutcome = await Promise.race([
      app.ready().then(() => 'booted'),
      new Promise<string>((resolve) => setTimeout(() => resolve('wedged'), 150)),
    ]);
    expect(readyOutcome).toBe('booted');
    expect(internal._closePromise).toBeNull();
    await app.close();
  });
});

describe('teardown cycle isolation', () => {
  it('executes non-cyclic extensions, dependencies, and onClose barriers before returning TeardownCycleError', async () => {
    const destroyed: string[] = [];
    const app = createApp();

    app.extend({
      name: 'db',
      setup: () => undefined,
      destroy: () => {
        destroyed.push('db');
      },
    });
    app.extend({
      name: 'alpha',
      needs: ['beta', 'db'],
      setup: () => undefined,
      destroy: () => {
        destroyed.push('alpha');
      },
    });
    app.extend({
      name: 'beta',
      needs: ['alpha'],
      setup: () => undefined,
      destroy: () => {
        destroyed.push('beta');
      },
    });
    app.extend({
      name: 'redis',
      setup: () => undefined,
      destroy: () => {
        destroyed.push('redis');
      },
    });
    app.onClose(() => {
      destroyed.push('barrier');
    });

    const errors = await app.close();

    expect(destroyed).toContain('barrier');
    expect(destroyed).toContain('redis');
    expect(destroyed).toContain('db');
    expect(destroyed).not.toContain('alpha');
    expect(destroyed).not.toContain('beta');
    expect(destroyed.indexOf('barrier')).toBeLessThan(destroyed.indexOf('db'));

    const cycleErr = errors.find((e) => errorCode(e) === 'NR_CORE_TEARDOWN_CYCLE');
    expect(cycleErr).toBeDefined();
    expect(cycleErr?.name).toBe('TeardownCycleError');
  });

  it('preserves non-cyclic unit errors alongside TeardownCycleError', async () => {
    const app = createApp();
    app.extend({
      name: 'alpha',
      needs: ['beta'],
      setup: () => undefined,
      destroy: () => undefined,
    });
    app.extend({
      name: 'beta',
      needs: ['alpha'],
      setup: () => undefined,
      destroy: () => undefined,
    });
    app.extend({
      name: 'healthy-but-fails',
      setup: () => undefined,
      destroy: () => {
        throw new Error('pool-close-failed');
      },
    });

    const errors = await app.close();

    expect(errors.some((e) => errorCode(e) === 'NR_CORE_TEARDOWN_CYCLE')).toBe(true);
    expect(errors.some((e) => e.message === 'pool-close-failed')).toBe(true);
  });

  it('never attributes isolated cyclic predecessors in TeardownBlockedError.blockedBy', async () => {
    const app = createApp();
    app.extend({
      name: 'db',
      setup: () => undefined,
      destroy: () => undefined,
    });
    app.extend({
      name: 'failing-mid',
      needs: ['db'],
      setup: () => undefined,
      destroy: () => {
        throw new Error('mid-boom');
      },
    });
    app.extend({
      name: 'cycle-a',
      needs: ['cycle-b', 'db'],
      setup: () => undefined,
      destroy: () => undefined,
    });
    app.extend({
      name: 'cycle-b',
      needs: ['cycle-a'],
      setup: () => undefined,
      destroy: () => undefined,
    });

    const errors = await app.close({ onUnitRejection: 'block-dependents' });

    expect(errors.some((e) => errorCode(e) === 'NR_CORE_TEARDOWN_CYCLE')).toBe(true);
    const blocked = errors.find((e) => errorCode(e) === 'NR_CORE_TEARDOWN_BLOCKED') as
      | (Error & { blockedBy?: readonly string[] })
      | undefined;
    expect(blocked).toBeDefined();
    expect(blocked?.blockedBy).toEqual(['failing-mid']);
    expect(blocked?.blockedBy).not.toContain('cycle-a');
    expect(blocked?.blockedBy).not.toContain('cycle-b');
  });

  it('runs a non-cyclic dependent X whose target A belongs to cycle A <-> B', async () => {
    const trace: string[] = [];
    const app = createApp();
    app.extend({
      name: 'cycle-a',
      needs: ['cycle-b'],
      setup: () => undefined,
      destroy: () => {
        trace.push('cycle-a');
      },
    });
    app.extend({
      name: 'cycle-b',
      needs: ['cycle-a'],
      setup: () => undefined,
      destroy: () => {
        trace.push('cycle-b');
      },
    });
    app.extend({
      name: 'leaf-x',
      needs: ['cycle-a'],
      setup: () => undefined,
      destroy: () => {
        trace.push('leaf-x');
      },
    });

    const errors = await app.close();

    expect(trace).toEqual(['leaf-x']);
    expect(errors).toHaveLength(1);
    expect(errorCode(errors[0])).toBe('NR_CORE_TEARDOWN_CYCLE');
  });
});

describe('symmetric boot-time baked mount restore across reboots', () => {
  it('restores boot-time baked router mounts cleanly across 3+ reboot cycles without poisoning', async () => {
    const adminChild = createRouter();
    adminChild.get('/secret', (ctx) => ctx.json({ secret: true }));
    const app = createRestartableApp({ router: createRouter() });
    app.get('/health', (ctx) => ctx.json({ status: 'ok' }));

    for (let cycle = 1; cycle <= 4; cycle++) {
      const ext: Extension = {
        name: 'admin-feature',
        setup: ({ app: host }) => {
          host.use(async (ctx, next) => {
            if (!ctx.path.startsWith('/admin') || ctx.headers['authorization'] === 'Bearer ok') {
              await next();
              return;
            }
            ctx.status = 401;
            ctx.json({ error: 'unauthorized' });
          });
          (host as unknown as Application).route('/admin', adminChild);
        },
      };
      app.extend(ext);
      await app.ready();

      const health = await appFetch(app, new Request('http://localhost/health'));
      expect(health.status).toBe(200);

      const unauth = await appFetch(app, new Request('http://localhost/admin/secret'));
      expect(unauth.status).toBe(401);

      const authed = await appFetch(app, 
        new Request('http://localhost/admin/secret', {
          headers: { authorization: 'Bearer ok' },
        })
      );
      expect(authed.status).toBe(200);
      expect(await authed.json()).toEqual({ secret: true });

      const closeErrors = await app.close();
      expect(closeErrors).toEqual([]);
    }

    await app.ready();
    const afterRebootWithoutExt = await appFetch(app, new Request('http://localhost/admin/secret'));
    expect(afterRebootWithoutExt.status).toBe(404);
    const healthStillWorks = await appFetch(app, new Request('http://localhost/health'));
    expect(healthStillWorks.status).toBe(200);
    await app.close();
  });

  it('preserves pre-boot baked mounts while removing boot-time baked mounts on close()', async () => {
    const publicChild = createRouter();
    publicChild.get('/ping', (ctx) => ctx.json({ pong: true }));
    const adminChild = createRouter();
    adminChild.get('/secret', (ctx) => ctx.json({ secret: true }));

    const app = createRestartableApp({ router: createRouter() });
    app.route('/api', publicChild);

    for (let cycle = 1; cycle <= 3; cycle++) {
      app.extend({
        name: 'admin-mount',
        setup: ({ app: host }) => {
          (host as unknown as Application).route('/admin', adminChild);
        },
      });
      await app.ready();

      expect((await appFetch(app, new Request('http://localhost/api/ping'))).status).toBe(200);
      expect((await appFetch(app, new Request('http://localhost/admin/secret'))).status).toBe(200);

      await app.close();
    }

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/api/ping'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/admin/secret'))).status).toBe(404);
    await app.close();
  });

  it('poisons the app when snapshot replay fails after router reset() leaving a truncated router', async () => {
    const router = createRouter();
    const app = createRestartableApp({ router });
    app.get('/health', (ctx) => ctx.json({ ok: true }));
    app.extend({
      name: 'temp-direct-route',
      setup: ({ app: host }) => {
        (host as unknown as Application).get('/temp', (ctx) => ctx.json({ temp: true }));
      },
    });

    await app.ready();
    const origRoute = router.route.bind(router);
    router.route = (() => {
      throw new Error('replay-failed');
    }) as typeof router.route;

    try {
      await app.close();
    } finally {
      router.route = origRoute;
    }

    expect(router.compileRoutes()).toHaveLength(0);

    let caught: unknown;
    try {
      await app.ready();
    } catch (err) {
      caught = err;
    }
    expect(errorCode(caught)).toBe('NR_CORE_BOOT_ROLLBACK_RESIDUE');
  });

  it('replays a prefixed router cleanly without double-prefixing or poisoning when boot adds routes', async () => {
    const router = createRouter({ prefix: '/v1' });
    const app = createRestartableApp({ router });
    app.get('/health', (ctx) => ctx.json({ ok: true }));
    app.extend({
      name: 'extra-route',
      setup: ({ app: host }) => {
        (host as unknown as Application).get('/temp', (ctx) => ctx.json({ temp: true }));
      },
    });

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/v1/health'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/v1/temp'))).status).toBe(200);

    await app.close();

    const patterns = router.compileRoutes().map((r) => `${r.method} ${r.pattern}`);
    expect(patterns).not.toContain('GET /v1/v1/health');
    expect(patterns).toContain('GET /v1/health');
    expect(patterns).not.toContain('GET /v1/temp');

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/v1/health'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/v1/temp'))).status).toBe(404);
    await app.close();
  });

  it('replays real @nextrush/router app.all() with endpoint metadata across reboot cycles', async () => {
    const router = createRouter({ prefix: '/api' });
    const app = createRestartableApp({ router });
    app.all('/meta-all', endpoint({ summary: 'All meta', tags: ['v1'] }), (ctx) =>
      ctx.json({ method: ctx.method })
    );
    app.extend({
      name: 'boot-route',
      setup: ({ app: host }) => {
        (host as unknown as Application).get('/boot-only', (ctx) => ctx.json({ boot: true }));
      },
    });

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/api/meta-all'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/api/boot-only'))).status).toBe(200);

    await app.close();
    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/api/meta-all', { method: 'POST' }))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/api/boot-only'))).status).toBe(404);
    await app.close();
  });

  it('preserves a caller explicit sub.seal() across app.ready() and app.close() (SEC-RES-11)', async () => {
    const preSealedStage = createRouter();
    preSealedStage.get('/stage-locked', (ctx) => ctx.json({ locked: true }));
    preSealedStage.seal();

    const sub = createRouter();
    sub.get('/locked', (ctx) => ctx.json({ locked: true }));

    const app = createApp({ router: createRouter() });
    app.use(preSealedStage.routes());
    app.route('/sub', sub);
    sub.seal();

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/stage-locked'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/sub/locked'))).status).toBe(200);
    await app.close();

    expect(() => preSealedStage.get('/after-close', (ctx) => ctx.json({ nope: true }))).toThrow();
    expect(() => sub.get('/after-close', (ctx) => ctx.json({ nope: true }))).toThrow();
  });
});
