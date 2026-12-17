import { describe, expect, it } from 'vitest';
import { INSPECT_PROVIDER, type Context, type Middleware } from '@nextrush/types';
import { createApp } from '@nextrush/core';
import { CAPABILITIES, buildApplicationModel } from '../index';
import { withCompileContract } from './_shared/compilable-test-router';

function createMockRouter(routes: { method: string; path: string; handler: (ctx: Context) => unknown }[]) {
  const mw: Middleware = async (ctx, next) => {
    const found = routes.find((r) => r.method === ctx.method && r.path === ctx.path);
    if (found) {
      await found.handler(ctx);
      return;
    }
    await next();
  };
  return withCompileContract({
    routes: () => mw,
    [INSPECT_PROVIDER]: () => ({
      routes: routes.map((r) => ({ method: r.method, path: r.path, state: 'declared' as const, middleware: [] })),
    }),
  });
}

describe('Wave 4 Task 5.1: CAPABILITIES & buildApplicationModel', () => {
  it('exposes CAPABILITIES with nextrush.capability.v1 contracts', () => {
    expect(CAPABILITIES.length).toBeGreaterThanOrEqual(10);
    for (const cap of CAPABILITIES) {
      expect(cap.schema).toBe('nextrush.capability.v1');
      expect(cap.id.length).toBeGreaterThan(0);
      expect(cap.supportedRuntimes.length).toBeGreaterThan(0);
    }
    const ids = CAPABILITIES.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'tree',
        'inspect',
        'middleware',
        'doctor',
        'explain',
        'context',
        'trace',
        'batch',
        'snapshot',
        'createReceipt',
      ]),
    );
  });

  it('buildApplicationModel builds nextrush.model.v1 without invoking async app.ready()', () => {
    let booted = false;
    const router = createMockRouter([
      { method: 'GET', path: '/users/:id', handler: (ctx) => ctx.json({ id: '1' }) },
      { method: 'POST', path: '/users', handler: (ctx) => ctx.json({ created: true }) },
    ]);

    const app = createApp({ router: router as never });
    app.extend({
      name: 'db-extension',
      setup() {
        booted = true;
      },
    });
    app.use((_ctx, next) => next());

    const model = buildApplicationModel(app);
    expect(booted).toBe(false);
    expect(model.schema).toBe('nextrush.model.v1');
    expect(model.ready).toBe(false);
    expect(model.routes.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /users/:id', 'POST /users']);
    expect(model.extensions).toContain('db-extension');
    expect(model.middleware.length).toBe(1);
    expect(model.middleware[0]?.state).toBe('unknown');
    expect(model.hashes.apiHash).toMatch(/^[0-9a-f]{8}$/);
    expect(model.hashes.topologyHash).toMatch(/^[0-9a-f]{8}$/);
    expect(model.hashes.securityHash).toMatch(/^[0-9a-f]{8}$/);
    expect(model.hashes.modelHash).toMatch(/^[0-9a-f]{8}$/);
  });

  it('produces independent hashes: adding a route changes apiHash without changing securityHash', () => {
    const r1 = createMockRouter([{ method: 'GET', path: '/health', handler: (ctx) => ctx.json({ ok: true }) }]);
    const a1 = createApp({ router: r1 as never });

    const r2 = createMockRouter([
      { method: 'GET', path: '/health', handler: (ctx) => ctx.json({ ok: true }) },
      { method: 'GET', path: '/metrics', handler: (ctx) => ctx.json({ ok: true }) },
    ]);
    const a2 = createApp({ router: r2 as never });

    const m1 = buildApplicationModel(a1);
    const m2 = buildApplicationModel(a2);

    expect(m1.hashes.apiHash).not.toBe(m2.hashes.apiHash);
    expect(m1.hashes.modelHash).not.toBe(m2.hashes.modelHash);
    expect(m1.hashes.securityHash).toBe(m2.hashes.securityHash);
  });
});

describe('router INSPECT_PROVIDER receiver binding', () => {
  it('reads routes from a class-based router whose provider depends on this', () => {
    class ClassRouter {
      private readonly opts = { prefix: '' };

      compileRoutes() {
        return [];
      }

      compileMatcher() {
        return {
          match: () => null,
          findAllowed: () => ({ allowed: [], allowHeader: '' }),
        };
      }

      [INSPECT_PROVIDER](): {
        providerId: string;
        data: { prefix: string; registrations: { method: string; path: string; middleware: [] }[] };
      } {
        return {
          providerId: 'nextrush.router',
          data: {
            prefix: this.opts.prefix,
            registrations: [{ method: 'GET', path: '/health', middleware: [] }],
          },
        };
      }
    }

    const app = createApp({ router: new ClassRouter() as never });
    const model = buildApplicationModel(app);

    expect(model.routes).toEqual([expect.objectContaining({ method: 'GET', path: '/health' })]);
    expect(model.missingProviders).not.toContain('router');
  });
});
