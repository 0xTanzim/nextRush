import type { Context, Extension, Middleware, Router } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { createMockContext } from './_shared/create-mock-context';

function fakeRouter(): Router {
  const handlers = new Map<string, (ctx: Context) => unknown>();
  const router = {
    get(path: string, handler: (ctx: Context) => unknown) {
      handlers.set(path, handler);
      return router;
    },
    routes(): Middleware {
      return (ctx, next) => {
        const handler = handlers.get(ctx.path);
        if (handler === undefined) return next === undefined ? RESOLVED_PROMISE : next();
        return Promise.resolve(handler(ctx)).then(() => undefined);
      };
    },
  };
  return router as unknown as Router;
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
    const app = createApp({ router: fakeRouter() });
    const baseline = app.middlewareCount;
    for (let cycle = 1; cycle <= 4; cycle++) {
      const counter = { runs: 0 };
      app.extend(countingExtension('counter', counter));
      await app.ready();
      expect(app.middlewareCount).toBe(baseline + 2);
      await app.callback()(createMockContext());
      expect(counter.runs).toBe(1);
      await app.close();
      expect(app.middlewareCount).toBe(baseline);
    }
  });

  it('keeps user-registered middleware in order and drops only boot-added entries', async () => {
    const order: string[] = [];
    const app = createApp({ router: fakeRouter() });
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
    expect(app.middlewareCount).toBe(3);
  });

  it('handles a router-less app whose extension adds middleware (no router pop to hide the leak)', async () => {
    const app = createApp();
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
    const app = createApp({ router: fakeRouter() });
    const counter = { runs: 0 };
    app.get('/', (ctx) => ctx.json({ ok: true }));
    for (let cycle = 1; cycle <= 3; cycle++) {
      app.extend(countingExtension('counter', counter));
      const res = await app.fetch(new Request('http://localhost/'));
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
    expect(app.middlewareCount).toBe(baseline + 2);
    await app.callback()(createMockContext());
    expect(counter.runs).toBe(1);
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

  it('rolls back AX middleware/mount ledgers and destroys already-booted extensions on failed boot', async () => {
    const { buildApplicationModel } = await import('../ax');
    const app = createApp();
    let destroyed = 0;
    app.extend({
      name: 'db',
      setup: ({ app: host }) => {
        host.use(async (_c, next) => next());
      },
      destroy: () => {
        destroyed += 1;
      },
    });
    app.extend({
      name: 'failing',
      setup: () => {
        throw new Error('boot failure');
      },
    });

    await expect(app.ready()).rejects.toThrow('boot failure');
    expect(app.middlewareCount).toBe(0);
    expect(buildApplicationModel(app).middleware).toHaveLength(0);
    expect(destroyed).toBe(1);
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
  it('throws TELEMETRY_ALREADY_SEALED after start()', () => {
    const app = createApp();
    app.start();
    expect(() => app.setTelemetryObserver({} as never)).toThrow(
      expect.objectContaining({ code: 'TELEMETRY_ALREADY_SEALED' })
    );
  });

  it('throws after ready()', async () => {
    const app = createApp();
    await app.ready();
    expect(() => app.setTelemetryObserver({} as never)).toThrow(
      expect.objectContaining({ code: 'TELEMETRY_ALREADY_SEALED' })
    );
  });

  it('still accepts an observer before boot', () => {
    const app = createApp();
    const observer = {} as never;
    expect(app.setTelemetryObserver(observer)).toBe(app);
    expect((app as unknown as { _telemetryObserver?: unknown })._telemetryObserver).toBe(observer);
  });
});
