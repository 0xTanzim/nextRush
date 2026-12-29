import { appFetch } from '../_test-fetch';
import type { Context, Middleware } from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRouter } from '@nextrush/router';
import { createApp } from '@nextrush/core';

const LATE_MUTATORS = [
  'use',
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'all',
  'query',
  'head',
  'mount',
  'group',
  'redirect',
] as const;

type LateMutator = (typeof LATE_MUTATORS)[number];

function stampHeader(name: string, value: string): Middleware {
  return (async (ctx: Context, next: () => Promise<void>): Promise<void> => {
    ctx.set(name, value);
    await next();
  }) as Middleware;
}

function mutate(router: ReturnType<typeof createRouter>, verb: LateMutator): void {
  const noop = async (_ctx: Context, next: () => Promise<void>): Promise<void> => next();
  const handler = (ctx: Context) => ctx.json({ ok: true });
  switch (verb) {
    case 'use':
      router.use(noop);
      return;
    case 'mount':
      router.mount('/nested', createRouter());
      return;
    case 'group':
      router.group('/grouped', () => {
        router.get('/inside', handler);
      });
      return;
    case 'redirect':
      router.redirect('/from', '/to');
      return;
    case 'all':
      router.all('/any', handler);
      return;
    default:
      router[verb]('/late', handler);
  }
}

describe('a router claimed by app.route() rejects later registration', () => {
  it('throws instead of dropping middleware registered after app.route()', async () => {
    const app = createApp({ router: createRouter() });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.route('/api', sub);

    let error: unknown;
    try {
      sub.use(stampHeader('x-late', 'yes'));
    } catch (err: unknown) {
      error = err;
    }

    expect(error).toMatchObject({ code: 'NR_APP_SEALED' });
    expect(sub.isSealed).toBe(true);

    const res = await appFetch(app, new Request('http://localhost/api/x'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-late')).toBeNull();
  });

  it('throws instead of dropping a route registered after app.route()', async () => {
    const app = createApp({ router: createRouter() });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.route('/api', sub);

    expect(() => sub.get('/late', (ctx) => ctx.json({ late: true }))).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );

    const res = await appFetch(app, new Request('http://localhost/api/late'));
    expect(res.status).toBe(404);
  });

  it('names the mount prefix that claimed the router and the order that avoids the drop', () => {
    const app = createApp({ router: createRouter() });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.route('/api/v1', sub);

    let message = '';
    let fix = '';
    try {
      sub.use(stampHeader('x-late', 'yes'));
    } catch (err: unknown) {
      const diagnostic = err as { message: string; fix?: string; details?: { operation?: string } };
      message = diagnostic.message;
      fix = diagnostic.fix ?? '';
      expect(diagnostic.details?.operation).toBe('router.use()');
    }

    expect(message).toContain('"/api/v1"');
    expect(message).toContain('sealed by its mount');
    expect(fix).toContain("app.route(\"/api/v1\", router)");
    expect(fix).toContain("router.mount(\"/api/v1\", router)");
  });

  it('throws for a nested mount under a router that a parent already mounted', () => {
    const parent = createRouter();
    const child = createRouter();
    parent.mount('/child', child);

    expect(() => child.mount('/grandchild', createRouter())).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
  });

  it('throws when a boot-time extension mutates a router another extension mounted', async () => {
    const app = createApp({ router: createRouter() });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));

    app.extend({
      name: 'mounts',
      setup: () => {
        app.route('/api', sub);
      },
    });
    let captured: unknown;
    app.extend({
      name: 'mutates',
      setup: () => {
        try {
          sub.use(stampHeader('x-late', 'yes'));
        } catch (err: unknown) {
          captured = err;
        }
      },
    });

    await app.ready();

    expect(captured).toMatchObject({ code: 'NR_APP_SEALED' });
    const res = await appFetch(app, new Request('http://localhost/api/x'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-late')).toBeNull();
  });

  it('applies middleware added after a prefix-isolated app.route() mount because the mount is live', async () => {
    const app = createApp();
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.route('/api', sub);

    sub.use(stampHeader('x-late', 'yes'));

    const res = await appFetch(app, new Request('http://localhost/api/x'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-late')).toBe('yes');
  });

  it('reports app.route() as the operation when mounting an already-sealed router', async () => {
    const first = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    first.use(sub.routes());
    await first.ready();

    const second = createApp({ router: createRouter() });
    let caught: unknown;
    try {
      second.route('/api', sub);
    } catch (err: unknown) {
      caught = err;
    }

    expect(caught).toMatchObject({
      code: 'NR_APP_SEALED',
      details: expect.objectContaining({ operation: 'app.route()' }),
    });
    await first.close();
  });

  it('leaves the child router unsealed when app.route() fails with an invalid mount prefix', () => {
    const app = createApp({ router: createRouter() });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));

    expect(() => app.route(['/api', ''], sub)).toThrow(
      expect.objectContaining({ code: 'NR_RTR_INVALID_MOUNT_PREFIX' })
    );
    expect(sub.isSealed).toBe(false);
    expect(() => sub.use(stampHeader('x-ok', '1'))).not.toThrow();
  });

  it('leaves the child router unsealed when router.mount() throws during app.route()', () => {
    const root = createRouter();
    const originalMount = root.mount.bind(root);
    root.mount = () => {
      throw new Error('simulated mount failure');
    };
    const app = createApp({ router: root });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));

    expect(() => app.route('/api', sub)).toThrow('simulated mount failure');
    expect(sub.isSealed).toBe(false);
    expect(() => sub.use(stampHeader('x-retry', '1'))).not.toThrow();
    expect(() => sub.reset()).not.toThrow();

    root.mount = originalMount;
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    expect(() => app.route('/api', sub)).not.toThrow();
    expect(sub.isSealed).toBe(true);
  });

  it('unseals a child router claimed during a boot extension when boot subsequently fails', async () => {
    const app = createApp({ router: createRouter() });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));

    app.extend({
      name: 'mounts-sub',
      setup: () => {
        app.route('/api', sub);
      },
    });
    app.extend({
      name: 'fails-boot',
      setup: () => {
        throw new Error('boot aborted');
      },
    });

    await expect(app.ready()).rejects.toThrow('boot aborted');
    expect(sub.isSealed).toBe(false);
    expect(() => sub.use(stampHeader('x-after-rollback', '1'))).not.toThrow();
    expect(() => sub.reset()).not.toThrow();
  });

  it('unseals an unapplied boot-claimed router even when an earlier boot route poisoned residue', async () => {
    const app = createApp({ router: createRouter() });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));

    app.extend({
      name: 'adds-direct-route',
      setup: () => {
        app.get('/direct', (ctx) => ctx.json({ direct: true }));
      },
    });
    app.extend({
      name: 'mounts-sub',
      setup: () => {
        app.route('/api', sub);
      },
    });
    app.extend({
      name: 'fails-boot',
      setup: () => {
        throw new Error('boot aborted after direct route');
      },
    });

    await expect(app.ready()).rejects.toThrow('boot aborted after direct route');
    expect(sub.isSealed).toBe(false);
    expect(() => sub.use(stampHeader('x-reusable', '1'))).not.toThrow();
    expect(() => sub.reset()).not.toThrow();
  });

  it('keeps an applied or partially copied boot-claimed router sealed while unsealing unreached later ones', async () => {
    const root = createRouter();
    root.get('/v2/users/:id', (ctx) => ctx.json({ existing: true }));
    const app = createApp({ router: root });
    const appliedSub = createRouter();
    appliedSub.get('/ok', (ctx) => ctx.json({ ok: true }));
    const partialSub = createRouter();
    partialSub.get('/users/:userId', (ctx) => ctx.json({ child: true }));
    const unreachedSub = createRouter();
    unreachedSub.get('/never', (ctx) => ctx.json({ never: true }));

    app.extend({
      name: 'mounts-three',
      setup: () => {
        app.route('/applied', appliedSub);
        app.route(['/v1', '/v2'], partialSub);
        app.route('/later', unreachedSub);
      },
    });

    await expect(app.ready()).rejects.toThrow();
    expect(appliedSub.isSealed).toBe(true);
    expect(partialSub.isSealed).toBe(true);
    expect(unreachedSub.isSealed).toBe(false);
    expect(() => unreachedSub.reset()).not.toThrow();
  });

  it('keeps a boot-claimed router sealed on rollback if it was also directly copied via router.mount()', async () => {
    const root = createRouter();
    const app = createApp({ router: root });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));

    app.extend({
      name: 'claims-and-direct-mounts',
      setup: () => {
        app.route('/api', sub);
        root.mount('/direct', sub);
        throw new Error('boot aborted after direct mount');
      },
    });

    await expect(app.ready()).rejects.toThrow('boot aborted after direct mount');
    expect(root.match('GET', '/direct/x')).not.toBeNull();
    expect(sub.isSealed).toBe(true);
    expect(() => sub.use(stampHeader('x-late', '1'))).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
  });

  it('keeps a boot-claimed router sealed when router.mount() succeeds but post-mount route diff throws', async () => {
    const root = createRouter();
    Object.defineProperty(root, 'matchingOptions', { value: undefined, configurable: true });
    const origCompile = root.compileRoutes.bind(root);
    let mountDone = false;
    const origMount = root.mount.bind(root);
    root.mount = (...args: Parameters<typeof root.mount>) => {
      const res = origMount(...args);
      mountDone = true;
      return res;
    };
    root.compileRoutes = () => {
      if (mountDone) throw new Error('post-mount diff failure');
      return origCompile();
    };

    const app = createApp({ router: root });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));

    app.extend({
      name: 'mounts-sub',
      setup: () => {
        app.route('/api', sub);
      },
    });

    await expect(app.ready()).rejects.toThrow('post-mount diff failure');
    expect(sub.isSealed).toBe(true);
  });

  it('leaves the child router unsealed when router.mount() fails mid-copy on duplicate static conflict', () => {
    const root = createRouter();
    root.get('/api/x', (ctx) => ctx.json({ existing: true }));
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ child: true }));

    root.seal();
    expect(() => root.mount('/api', sub)).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(sub.isSealed).toBe(false);
    expect(() => sub.reset()).not.toThrow();
  });

  it('keeps the child router sealed when a multi-prefix app.route() fails after mounting an earlier prefix', async () => {
    const root = createRouter();
    root.get('/v2/users/:id', (ctx) => ctx.json({ existing: true }));
    const app = createApp({ router: root });
    const sub = createRouter();
    sub.get('/users/:userId', (ctx) => ctx.json({ child: true }));

    expect(() => app.route(['/v1', '/v2'], sub)).toThrow();
    expect(sub.isSealed).toBe(true);
    expect(() => sub.use(stampHeader('x-late', '1'))).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );

    const res = await appFetch(app, new Request('http://localhost/v1/users/42'));
    expect(res.status).toBe(200);
  });

  it('applies middleware registered before app.route() to the copied pipeline', async () => {
    const app = createApp({ router: createRouter() });
    const sub = createRouter();
    sub.use(stampHeader('x-early', 'yes'));
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.route('/api', sub);

    const res = await appFetch(app, new Request('http://localhost/api/x'));

    expect(res.status).toBe(200);
    expect(res.headers.get('x-early')).toBe('yes');
  });

  it('leaves a router that was never mounted mutable', async () => {
    const app = createApp({ router: createRouter() });
    const sub = createRouter();
    const loose = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.route('/api', sub);

    expect(() => loose.use(stampHeader('x-loose', 'yes'))).not.toThrow();
    expect(loose.isSealed).toBe(false);
  });

  it('throws NR_APP_SEALED for every late registration verb on any mount prefix', async () => {
    await fc.assert(
      fc.property(
        fc.stringMatching(/^\/[a-z]{1,8}(\/[a-z]{1,8})?$/),
        fc.constantFrom(...LATE_MUTATORS),
        (prefix, verb) => {
          const app = createApp({ router: createRouter() });
          const sub = createRouter();
          sub.get('/x', (ctx) => ctx.json({ ok: true }));
          app.route(prefix, sub);

          let error: unknown;
          try {
            mutate(sub, verb);
          } catch (err: unknown) {
            error = err;
          }

          expect(error, `${verb} after app.route(${prefix}) must raise NR_APP_SEALED`).toMatchObject({
            code: 'NR_APP_SEALED',
          });
        }
      ),
      { numRuns: 60 }
    );
  });

  it('applies every registration verb issued before the mount', async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...LATE_MUTATORS), (verb) => {
        const app = createApp({ router: createRouter() });
        const sub = createRouter();
        mutate(sub, verb);
        expect(() => app.route('/api', sub)).not.toThrow();
        expect(sub.isSealed).toBe(true);
      }),
      { numRuns: LATE_MUTATORS.length }
    );
  });
});
