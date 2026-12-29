import { appFetch } from '../_test-fetch';
import { describe, expect, it } from 'vitest';
import { SECURITY_AUDIT } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import { createRouter } from '@nextrush/router';
import { compose } from '@nextrush/stage/exec';
import { cors } from '@nextrush/cors';
import { createApp } from '@nextrush/core';
import { createRestartableApp } from '@nextrush/core/restartable';

const ATTACK_ORIGIN = 'https://attacker.example';

async function originOf(app: ReturnType<typeof createApp>, path: string) {
  const res = await appFetch(app, new Request(`http://localhost${path}`, {
    headers: { origin: ATTACK_ORIGIN },
  }));
  return { status: res.status, acao: res.headers.get('access-control-allow-origin') };
}

describe('a router reachable from a booted app is sealed', () => {
  it('rejects middleware registered on a routes() child after ready()', async () => {
    const app = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.use(sub.routes());

    await app.ready();
    const before = await originOf(app, '/x');

    expect(() => sub.use(async (_ctx, next) => next())).toThrow(/sealed/i);
    const after = await originOf(app, '/x');

    expect(before).toEqual({ status: 200, acao: null });
    expect(after).toEqual({ status: 200, acao: null });
  });

  it('rejects middleware on an app.route() child when the app has no root router', async () => {
    const app = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.route('/api', sub);

    await app.ready();
    const before = await originOf(app, '/api/x');

    expect(() => sub.use(async (_ctx, next) => next())).toThrow(/sealed/i);

    expect(before).toEqual({ status: 200, acao: null });
  });

  it('rejects middleware on a router wrapped in compose() before app.use()', async () => {
    const app = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.use(compose([sub.routes()]));

    await app.ready();
    const before = await originOf(app, '/x');

    expect(() => sub.use(async (_ctx, next) => next())).toThrow(/sealed/i);

    expect(before).toEqual({ status: 200, acao: null });
  });

  it('rejects middleware on a router mounted in a route-entry position', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    const sub = createRouter();
    sub.get('/inner', (ctx) => ctx.json({ ok: true }));
    app.get('/inner', sub.routes());

    await app.ready();
    const before = await originOf(app, '/inner');

    expect(
      () => sub.use(async (_ctx, next) => next()),
      'route-entry mounted router was never sealed, so post-boot middleware is live but unaudited'
    ).toThrow(/sealed/i);
    const after = await originOf(app, '/inner');

    expect(before).toEqual({ status: 200, acao: null });
    expect(after).toEqual({ status: 200, acao: null });
  });

  it('rejects reset() on a sealed router', async () => {
    const app = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.use(sub.routes());

    await app.ready();

    expect(() => sub.reset()).toThrow(/sealed/i);
    expect(sub.isSealed).toBe(true);
  });
});

describe('secure sealing preserves legitimate lifecycle', () => {
  it('does not seal an unrelated router and it still dispatches', async () => {
    const mounted = createRouter();
    mounted.get('/x', (ctx) => ctx.json({ ok: true }));
    const unrelatedApp = createApp({ env: 'production', router: createRouter() });
    const unrelated = unrelatedApp.router;
    if (unrelated === undefined) throw new Error('expected router');
    unrelated.get('/y', (ctx) => ctx.json({ y: true }));

    const app = createApp({ env: 'production' });
    app.use(mounted.routes());
    await app.ready();

    expect(() => unrelated.get('/z', (ctx) => ctx.json({ z: true }))).not.toThrow();
    const res = await appFetch(unrelatedApp, new Request('http://localhost/y'));
    expect(res.status).toBe(200);
  });

  it('restores the documented reset() reuse contract after close()', async () => {
    const app = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.use(sub.routes());

    await app.ready();
    await app.close();

    expect(() => sub.reset()).not.toThrow();
    expect(sub.isSealed).toBe(false);
  });

  it('keeps the app and its router consistent after close()', async () => {
    const app = createRestartableApp({ env: 'production', router: createRouter() });
    app.get('/x', (ctx) => ctx.json({ ok: true }));

    await app.ready();
    await app.close();

    expect(() => app.use(async (_ctx, next) => next())).not.toThrow();
    expect(() => app.get('/y', (ctx) => ctx.json({ y: true }))).not.toThrow();
  });

  it('seals nested routers mounted via routes() inside a stage-mounted router', async () => {
    const app = createApp({ env: 'production' });
    const outer = createRouter();
    const inner = createRouter();
    inner.get('/leaf', (ctx) => ctx.json({ ok: true }));
    outer.get('/leaf', inner.routes(), async (_ctx, next) => next());
    app.use(outer.routes());

    await app.ready();

    expect(outer.isSealed).toBe(true);
    expect(inner.isSealed).toBe(true);
    expect(() => inner.use(async (_ctx, next) => next())).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => inner.get('/late', (ctx) => ctx.json({ late: true }))).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
  });

  it('seals multi-level route-entry routers transitively on boot and unseals on close()', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    const mid = createRouter();
    const leaf = createRouter();
    leaf.get('/deep', (ctx) => ctx.json({ deep: true }));
    mid.get('/deep', leaf.routes(), async (_ctx, next) => next());
    app.get('/deep', mid.routes(), async (_ctx, next) => next());

    await app.ready();

    expect(mid.isSealed).toBe(true);
    expect(leaf.isSealed).toBe(true);
    expect(() => leaf.use(async (_ctx, next) => next())).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );

    await app.close();

    expect(mid.isSealed).toBe(false);
    expect(leaf.isSealed).toBe(false);
  });

  it('preserves a shared router seal held by another live app when one app closes', async () => {
    const shared = createRouter();
    shared.get('/shared', (ctx) => ctx.json({ ok: true }));
    const appA = createApp({ env: 'production', router: shared });
    const appB = createApp({ env: 'production' });
    appB.use(shared.routes());

    await appA.ready();
    await appB.ready();

    await appA.close();
    expect(shared.isSealed).toBe(true);
    expect(() => shared.use(async (_ctx, next) => next())).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );

    await appB.close();
    expect(shared.isSealed).toBe(false);
    expect(() => shared.use(async (_ctx, next) => next())).not.toThrow();
  });

  it('preserves an explicit user router.seal() across app.close()', async () => {
    const explicit = createRouter();
    explicit.get('/locked', (ctx) => ctx.json({ ok: true }));
    explicit.seal();

    const app = createApp({ env: 'production' });
    app.use(explicit.routes());
    await app.ready();
    await app.close();

    expect(explicit.isSealed).toBe(true);
    expect(() => explicit.use(async (_ctx, next) => next())).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
  });

  it('unseals an app.route()-mounted router on close() so reset() reuse succeeds', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    const sub = createRouter();
    sub.get('/items', (ctx) => ctx.json({ ok: true }));
    app.route('/api', sub);

    expect(sub.isSealed).toBe(true);
    await app.ready();
    await app.close();

    expect(sub.isSealed).toBe(false);
    expect(() => sub.reset()).not.toThrow();
  });

  it('keeps a router sealed by a standalone mount after boot rollback releases the app claim', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    const child = createRouter();
    child.get('/items', (ctx) => ctx.json({ ok: true }));
    app.route('/api', child);
    const parent = createRouter();
    app.extend({
      name: 'mounts-child-into-parent',
      setup: () => {
        parent.mount('/api', child);
      },
    });
    app.extend({
      name: 'fails-boot',
      setup: () => {
        throw new Error('boot aborted');
      },
    });

    await expect(app.ready()).rejects.toThrow('boot aborted');
    await app.close();

    expect(parent.match('GET', '/api/items')).not.toBeNull();
    expect(child.isSealed).toBe(true);
    expect(() => child.use(async (_ctx, next) => next())).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
  });

  it('releases a partially copied app.route() claim on close() so reset() reuse succeeds', async () => {
    const root = createRouter();
    root.get('/v2/items', (ctx) => ctx.json({ ok: true }));
    const app = createApp({ env: 'production', router: root });
    const child = createRouter();
    child.get('/items', (ctx) => ctx.json({ ok: true }));

    expect(() => app.route(['/v1', '/v2'], child)).toThrow();
    expect(root.match('GET', '/v1/items')).not.toBeNull();
    expect(child.isSealed).toBe(true);
    expect(() => child.reset()).toThrow(expect.objectContaining({ code: 'NR_APP_SEALED' }));

    await app.close();

    expect(child.isSealed).toBe(false);
    expect(() => child.reset()).not.toThrow();
  });

  it('releases a partially copied boot mount claim after boot rollback so reset() reuse succeeds', async () => {
    const root = createRouter();
    root.get('/v2/items', (ctx) => ctx.json({ ok: true }));
    const app = createApp({ env: 'production', router: root });
    const child = createRouter();
    child.get('/items', (ctx) => ctx.json({ ok: true }));
    app.extend({
      name: 'mounts-child',
      setup: () => {
        app.route(['/v1', '/v2'], child);
      },
    });

    await expect(app.ready()).rejects.toThrow();
    expect(root.match('GET', '/v1/items')).not.toBeNull();
    expect(child.isSealed).toBe(true);

    await app.close();

    expect(child.isSealed).toBe(false);
    expect(() => child.reset()).not.toThrow();
  });

  it('unseals an app.route()-mounted router when close() is called before ready()', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    const sub = createRouter();
    sub.get('/items', (ctx) => ctx.json({ ok: true }));
    app.route('/api', sub);

    expect(sub.isSealed).toBe(true);
    await app.close();

    expect(sub.isSealed).toBe(false);
    expect(() => sub.reset()).not.toThrow();
  });

  it('keeps an app.route()-mounted router sealed until every sharing app has closed', async () => {
    const shared = createRouter();
    shared.get('/shared', (ctx) => ctx.json({ ok: true }));

    const appA = createApp({ env: 'production', router: createRouter() });
    appA.route('/a', shared);
    const appB = createApp({ env: 'production', router: createRouter() });
    appB.route('/b', shared);

    await appA.ready();
    await appB.ready();

    await appA.close();
    expect(shared.isSealed).toBe(true);
    expect(() => shared.reset()).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );

    await appB.close();
    expect(shared.isSealed).toBe(false);
    expect(() => shared.reset()).not.toThrow();
  });

  it('releases a failed app.route() claim even after the router was copied by an earlier app', async () => {
    const shared = createRouter();
    shared.get('/shared', (ctx) => ctx.json({ ok: true }));

    const appA = createApp({ env: 'production', router: createRouter() });
    appA.route('/a', shared);

    const rootB = createRouter();
    const appB = createApp({ env: 'production', router: rootB });
    rootB.mount = () => {
      throw new Error('simulated mount failure');
    };
    expect(() => appB.route('/b', shared)).toThrow('simulated mount failure');

    await appA.close();
    expect(shared.isSealed).toBe(false);
    expect(() => shared.reset()).not.toThrow();
  });

  it('keeps an earlier app.route() claim for the same app when a later mount of that router fails', async () => {
    const shared = createRouter();
    shared.get('/shared', (ctx) => ctx.json({ ok: true }));

    const root = createRouter();
    const app = createApp({ env: 'production', router: root });
    app.route('/a', shared);

    root.mount = () => {
      throw new Error('simulated mount failure');
    };
    expect(() => app.route('/b', shared)).toThrow('simulated mount failure');

    expect(shared.isSealed).toBe(true);
    expect(() => shared.use(async (_ctx, next) => next())).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    await app.close();
    expect(shared.isSealed).toBe(false);
  });

  it('releases the boot claim on rollback even when another app already sealed the router', async () => {
    const shared = createRouter();
    shared.get('/shared', (ctx) => ctx.json({ ok: true }));

    const appA = createApp({ env: 'production', router: createRouter() });
    appA.route('/a', shared);

    const appC = createApp({ env: 'production', router: createRouter() });
    appC.extend({
      name: 'claims-shared-router',
      setup: () => {
        appC.route('/c', shared);
      },
    });
    appC.extend({
      name: 'fails-boot',
      setup: () => {
        throw new Error('boot aborted');
      },
    });

    await expect(appC.ready()).rejects.toThrow('boot aborted');
    expect(shared.isSealed).toBe(true);

    await appA.close();
    expect(shared.isSealed).toBe(false);
    expect(() => shared.reset()).not.toThrow();
  });

  it('preserves middleware for unrelated routes after a partial app.route() failure', async () => {
    const root = createRouter();
    const existing = createRouter();
    existing.get('/ping', (ctx) => ctx.json({ ok: true }));
    root.mount('/existing', existing);

    const app = createApp({ router: root });
    root.get('/v2/items/:id', (ctx) => ctx.json({ existing: true }));

    const child = createRouter();
    child.get('/items/:itemId', (ctx) => ctx.json({ child: true }));

    expect(() => app.route(['/v1', '/v2'], child)).toThrow();

    app.use(async (ctx, next) => {
      ctx.set('x-after-error', 'ran');
      await next();
    });

    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/existing/ping'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-after-error')).toBe('ran');

    await app.close();
    expect(child.isSealed).toBe(false);
  });

  it('releases boot claims added by a resumed extension after close() cancelled boot', async () => {
    const child = createRouter();
    child.get('/late', (ctx) => ctx.json({ late: true }));

    let resumeExtension!: () => void;
    let extensionStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      extensionStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      resumeExtension = resolve;
    });

    let runCount = 0;
    const app = createRestartableApp({ router: createRouter() });
    app.extend({
      name: 'cancelled-boot-route',
      async setup() {
        runCount += 1;
        if (runCount === 1) {
          extensionStarted();
          await gate;
          app.route('/cancelled', child);
        }
      },
    });

    const bootPromise = app.ready();
    await started;
    const closePromise = app.close();
    resumeExtension();

    await expect(bootPromise).rejects.toThrow();
    await closePromise;

    expect(child.isSealed).toBe(false);
    expect(() => child.reset()).not.toThrow();

    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/cancelled/late'));
    expect(res.status).toBe(404);
    await app.close();
  });

  it('keeps pre-boot mounted child routers unsealed when a resumed extension adds a cancelled boot mount', async () => {
    const preBootChild = createRouter();
    preBootChild.get('/existing', (ctx) => ctx.json({ pre: true }));
    const lateChild = createRouter();
    lateChild.get('/late', (ctx) => ctx.json({ late: true }));

    let resumeExtension!: () => void;
    let extensionStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      extensionStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      resumeExtension = resolve;
    });

    const app = createApp({ router: createRouter() });
    app.route('/pre', preBootChild);
    app.extend({
      name: 'cancelled-preboot-seal',
      async setup() {
        extensionStarted();
        await gate;
        app.route('/cancelled', lateChild);
      },
    });

    const bootPromise = app.ready();
    await started;
    const closePromise = app.close();
    resumeExtension();

    await expect(bootPromise).rejects.toThrow();
    await closePromise;

    expect(preBootChild.isSealed).toBe(false);
    expect(lateChild.isSealed).toBe(false);
    expect(() => preBootChild.reset()).not.toThrow();
    expect(() => lateChild.reset()).not.toThrow();
  });

  it('preserves post-close user routes when an orphaned cancelled extension settles later', async () => {
    const freshChild = createRouter();
    freshChild.get('/fresh', (ctx) => ctx.json({ fresh: true }));

    let resumeExtension!: () => void;
    let extensionStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      extensionStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      resumeExtension = resolve;
    });

    let runCount = 0;
    const app = createRestartableApp({ router: createRouter() });
    app.extend({
      name: 'orphaned-after-close',
      async setup() {
        runCount += 1;
        if (runCount === 1) {
          extensionStarted();
          await gate;
        }
      },
    });

    const bootPromise = app.ready();
    await started;
    await app.close();

    app.route('/fresh', freshChild);
    resumeExtension();
    await expect(bootPromise).rejects.toThrow();

    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/fresh/fresh'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fresh: true });
    await app.close();
    expect(freshChild.isSealed).toBe(false);
  });

  it('releases late child router claims even when the root router is non-replayable', async () => {
    const root = createRouter();
    root.get('/users/:id<int>', (ctx) => ctx.json({ id: ctx.params.id }));
    const lateChild = createRouter();
    lateChild.get('/late', (ctx) => ctx.json({ late: true }));

    let resumeExtension!: () => void;
    let extensionStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      extensionStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      resumeExtension = resolve;
    });

    const app = createApp({ router: root });
    app.extend({
      name: 'cancelled-non-replayable',
      async setup() {
        extensionStarted();
        await gate;
        app.route('/cancelled', lateChild);
      },
    });

    const bootPromise = app.ready();
    await started;
    const closePromise = app.close();
    resumeExtension();

    await expect(bootPromise).rejects.toThrow();
    await closePromise;

    expect(lateChild.isSealed).toBe(false);
    expect(() => lateChild.reset()).not.toThrow();
  });

  it('rolls back middleware registered by a resumed extension after close() cancelled boot on a routerless app', async () => {
    let leakedMiddlewareRan = false;
    let resumeExtension!: () => void;
    let extensionStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      extensionStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      resumeExtension = resolve;
    });

    let runCount = 0;
    const app = createRestartableApp();
    app.extend({
      name: 'cancelled-routerless-mw',
      async setup() {
        runCount += 1;
        if (runCount === 1) {
          extensionStarted();
          await gate;
          app.use(async (_ctx, next) => {
            leakedMiddlewareRan = true;
            await next();
          });
        }
      },
    });

    const bootPromise = app.ready();
    await started;
    const closePromise = app.close();
    resumeExtension();

    await expect(bootPromise).rejects.toThrow();
    await closePromise;

    expect(app.middlewareCount).toBe(0);
    await app.ready();
    await appFetch(app, new Request('http://localhost/ping'));
    expect(leakedMiddlewareRan).toBe(false);
    await app.close();
  });

  it('releases baked child router claims during close() even when root.compileRoutes() throws', async () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/items', (ctx) => ctx.json({ ok: true }));

    const app = createApp({ router: root });
    app.route('/api', child);
    await app.ready();
    expect(child.isSealed).toBe(true);

    const origCompile = root.compileRoutes.bind(root);
    root.compileRoutes = () => {
      throw new Error('broken root compile');
    };

    try {
      await app.close();
    } catch {
      expect(child.isSealed).toBe(false);
    } finally {
      root.compileRoutes = origCompile;
    }

    expect(child.isSealed).toBe(false);
    expect(() => child.reset()).not.toThrow();
  });

  it('does not leak decorations, extensions, or onClose hooks when a cancelled extension resumes during close()', async () => {
    let resumeExtension!: () => void;
    let extensionStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      extensionStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      resumeExtension = resolve;
    });

    let leakedCloseRan = false;
    let decorateThrewCode: string | undefined;

    const app = createRestartableApp({ router: createRouter() });
    app.extend({
      name: 'cancelled-mutator',
      async setup(ctx) {
        extensionStarted();
        await gate;
        try {
          ctx.decorate('leakedService', { bad: true });
        } catch (err) {
          decorateThrewCode = (err as { code?: string }).code;
        }
        app.onClose(() => {
          leakedCloseRan = true;
        });
        app.extend({
          name: 'leaked-extension',
          setup: () => undefined,
        });
      },
    });

    const bootPromise = app.ready();
    await started;
    const closePromise = app.close();
    resumeExtension();

    await expect(bootPromise).rejects.toMatchObject({ code: 'APP_CLOSED_DURING_BOOT' });
    await closePromise;

    expect(decorateThrewCode).toBe('APP_CLOSED_DURING_BOOT');
    expect('leakedService' in app).toBe(false);
    expect(app.extensionCount).toBe(0);

    await app.ready();
    await app.close();
    expect(leakedCloseRan).toBe(false);
  });
});

describe('compose() must not launder security middleware past the boot audit', () => {
  function unsafeAuditedMiddleware(): Middleware {
    const mw: Middleware = async (_ctx, next) => next();
    Object.defineProperty(mw, SECURITY_AUDIT, {
      value: () => ({ level: 'throw', message: 'unsafe middleware configuration' }),
      enumerable: false,
    });
    return mw;
  }

  it('blocks an unsafe audited middleware mounted directly', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    app.use(unsafeAuditedMiddleware());
    app.get('/x', (ctx) => ctx.json({ ok: true }));

    await expect(app.ready()).rejects.toThrow(/security-boundaries/i);
  });

  it('blocks the same unsafe audited middleware when wrapped in compose()', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    app.use(compose([unsafeAuditedMiddleware()]));
    app.get('/x', (ctx) => ctx.json({ ok: true }));

    await expect(
      app.ready(),
      'compose() dropped SECURITY_AUDIT, so an unsafe middleware laundered through compose() booted clean'
    ).rejects.toThrow(/security-boundaries/i);
  });

  it('still boots a safe configuration through compose()', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    app.use(compose([cors({ origin: ['https://app.example'] })]));
    app.get('/x', (ctx) => ctx.json({ ok: true }));

    await expect(app.ready()).resolves.toBeDefined();
  });
});
