import type { Context, Middleware } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import type { Routable } from '../application-types';
import { createMockContext } from './_shared/create-mock-context';
import { withCompileContract } from './_shared/compilable-test-router';

const ORIGINAL_PATH = Symbol.for('nextrush.originalPath');
const ROUTE_PREFIX = Symbol.for('nextrush.routePrefix');

interface Snapshot { original: unknown; prefix: unknown; path: string }

function snap(ctx: Context): Snapshot {
  const state = ctx.state as Record<symbol, unknown>;
  return { original: state[ORIGINAL_PATH], prefix: state[ROUTE_PREFIX], path: ctx.path };
}

function fallThroughRouter(onEnter?: (ctx: Context) => void, afterNext?: (ctx: Context) => void): Routable {
  return withCompileContract({
    routes(): Middleware {
      return async (ctx, next) => {
        onEnter?.(ctx);
        await next();
        afterNext?.(ctx);
      };
    },
  });
}

describe('mount state scoping', () => {
  it.each([
    ['sync', false],
    ['async', true],
  ])('downstream of a mount that falls through sees no stale prefix (%s)', async (_label, asyncDownstream) => {
    const app = createApp();
    let downstream: Snapshot | undefined;
    app.route('/api', fallThroughRouter());
    app.use(((ctx: Context) => {
      downstream = snap(ctx);
      return asyncDownstream ? Promise.resolve() : RESOLVED_PROMISE;
    }) as Middleware);

    await app.callback()(createMockContext({ path: '/api/users' }));

    expect(downstream).toEqual({ original: undefined, prefix: undefined, path: '/api/users' });
  });

  it('the mount state is re-established for the mounted router after next() returns', async () => {
    const app = createApp();
    let after: Snapshot | undefined;
    app.route('/api', fallThroughRouter(undefined, (ctx) => (after = snap(ctx))));
    app.use((() => Promise.resolve()) as Middleware);

    await app.callback()(createMockContext({ path: '/api/users' }));

    expect(after).toEqual({ original: '/api/users', prefix: '/api', path: '/users' });
  });

  it('a nested mount restores the outer mount state instead of wiping it', async () => {
    const app = createApp();
    const events: Record<string, Snapshot> = {};
    const inner: Routable = withCompileContract({
      routes(): Middleware {
        return async (ctx) => {
          events.inner = snap(ctx);
        };
      },
    });
    const outer: Routable = withCompileContract({
      routes(): Middleware {
        return async (ctx, next) => {
          events.outerBefore = snap(ctx);
          await next();
          events.outerAfter = snap(ctx);
        };
      },
    });
    app.route('/a', outer);
    app.route('/a/b', inner);

    await app.callback()(createMockContext({ path: '/a/b/c' }));

    expect(events.outerBefore).toEqual({ original: '/a/b/c', prefix: '/a', path: '/b/c' });
    expect(events.inner).toEqual({ original: '/a/b/c', prefix: '/a/b', path: '/c' });
    expect(events.outerAfter).toEqual(events.outerBefore);
  });

  it('a failure past next() leaves the outside view: full path and no mount state', async () => {
    const app = createApp();
    const boom: Routable = withCompileContract({
      routes(): Middleware {
        return () => {
          throw new Error('boom');
        };
      },
    });
    let outerAfter: Snapshot | undefined;
    const outer: Routable = withCompileContract({
      routes(): Middleware {
        return async (ctx, next) => {
          try {
            await next();
          } catch {
            outerAfter = snap(ctx);
          }
        };
      },
    });
    app.route('/a', outer);
    app.route('/a/b', boom);

    await app.callback()(createMockContext({ path: '/a/b/c' }));

    expect(outerAfter).toEqual({ original: undefined, prefix: undefined, path: '/a/b/c' });
  });

  it.each(['sync', 'async'] as const)(
    'unbaked mount restores ctx.originalPath and ctx.params on %s failure',
    async (mode) => {
      const parent = withCompileContract({
        options: { caseSensitive: false },
        routes: (): Middleware => (_ctx, next) => next(),
      });
      const child = withCompileContract({
        options: { caseSensitive: true },
        routes(): Middleware {
          return (ctx) => {
            (ctx as { originalPath?: string }).originalPath = ctx.path;
            (ctx as { params: Record<string, string> }).params = { id: '42', secret: 'leaked' };
            if (mode === 'sync') {
              throw new Error('sync-boom');
            }
            return Promise.reject(new Error('async-boom'));
          };
        },
      });

      let capturedPath: string | undefined;
      let capturedOriginalPath: string | undefined;
      let capturedParams: Record<string, string> | undefined;

      const app = createApp({ router: parent as never });
      app.setErrorHandler((_err, ctx) => {
        capturedPath = ctx.path;
        capturedOriginalPath = ctx.originalPath;
        capturedParams = ctx.params;
        ctx.json({ caught: true }, 500);
      });
      app.route('/Strict', child);
      await app.ready();

      const ctx = createMockContext({ path: '/Strict/Items/42', originalPath: '/Strict/Items/42' });
      await app.callback()(ctx);

      expect(capturedPath).toBe('/Strict/Items/42');
      expect(capturedOriginalPath).toBe('/Strict/Items/42');
      expect(capturedParams).toEqual({});
    }
  );

  it('optionsDiffer unbaked mount at "/" restores ctx.path, ctx.originalPath, and ctx.params on miss and throw', async () => {
    const parent = withCompileContract({
      options: { caseSensitive: true },
      routes: (): Middleware => (_ctx, next) => next(),
    });
    const insensitiveRootChild = withCompileContract({
      options: { caseSensitive: false },
      routes(): Middleware {
        return (ctx, next) => {
          (ctx as { path: string }).path = ctx.path.toLowerCase();
          (ctx as { originalPath?: string }).originalPath = ctx.path;
          (ctx as { params: Record<string, string> }).params = { leak: 'yes' };
          if (ctx.path === '/boom') {
            throw new Error('root-boom');
          }
          return next();
        };
      },
    });

    const app = createApp({ router: parent as never });
    let downstreamPath: string | undefined;
    let downstreamOriginal: string | undefined;
    let downstreamParams: Record<string, string> | undefined;
    let errorPath: string | undefined;
    let errorOriginal: string | undefined;
    let errorParams: Record<string, string> | undefined;

    app.setErrorHandler((_err, ctx) => {
      errorPath = ctx.path;
      errorOriginal = ctx.originalPath;
      errorParams = ctx.params;
      ctx.json({ error: true }, 500);
    });
    app.route('/', insensitiveRootChild);
    app.use((ctx) => {
      downstreamPath = ctx.path;
      downstreamOriginal = ctx.originalPath;
      downstreamParams = ctx.params;
      ctx.json({ ok: true });
      return RESOLVED_PROMISE;
    });
    await app.ready();

    await app.callback()(createMockContext({ path: '/Admin/Secret', originalPath: '/Admin/Secret' }));
    expect(downstreamPath).toBe('/Admin/Secret');
    expect(downstreamOriginal).toBe('/Admin/Secret');
    expect(downstreamParams).toEqual({});

    await app.callback()(createMockContext({ path: '/Boom', originalPath: '/Boom' }));
    expect(errorPath).toBe('/Boom');
    expect(errorOriginal).toBe('/Boom');
    expect(errorParams).toEqual({});
  });

  it('unbaked custom mount without matchesMountPrefix rejects dot-segment traversal before prefix stripping', async () => {
    const routerlessApp = createApp();
    let childEntered = false;
    const opaqueChild = withCompileContract({
      routes(): Middleware {
        return (ctx) => {
          childEntered = true;
          ctx.json({ leaked: true });
          return RESOLVED_PROMISE;
        };
      },
    });

    routerlessApp.route('/Admin', opaqueChild);
    await routerlessApp.ready();

    const ctx = createMockContext({ path: '/Admin/../secret' });
    await routerlessApp.callback()(ctx);
    expect(childEntered).toBe(false);

    const parent = withCompileContract({
      options: { caseSensitive: false },
      routes: (): Middleware => (_ctx, next) => next(),
    });
    const hostApp = createApp({ router: parent as never });
    hostApp.route('/Admin', withCompileContract({
      options: { caseSensitive: true },
      routes(): Middleware {
        return (c) => {
          childEntered = true;
          c.json({ leaked: true });
          return RESOLVED_PROMISE;
        };
      },
    }));
    await hostApp.ready();
    const encodedCtx = createMockContext({ path: '/Admin/%2e%2e/secret' });
    await hostApp.callback()(encodedCtx);
    expect(childEntered).toBe(false);
    expect(encodedCtx.status).toBe(400);
    const literalCtx = createMockContext({ path: '/Admin/../secret' });
    await hostApp.callback()(literalCtx);
    expect(childEntered).toBe(false);
    expect(literalCtx.status).toBe(400);
    await hostApp.close();
  });

  it('preserves child params for outer middleware after an unbaked mount hit', async () => {
    const parent = withCompileContract({
      routes: (): Middleware => (_ctx, next) => next(),
    });
    const app = createApp({ router: parent as never });
    let seenAfter: Record<string, string> | undefined;
    app.use(async (ctx, next) => {
      await next();
      seenAfter = { ...ctx.params };
    });
    const child = withCompileContract({
      routes(): Middleware {
        return (ctx) => {
          ctx.params = { id: '42' };
          ctx.json({ id: '42' });
          return RESOLVED_PROMISE;
        };
      },
    });
    app.route('/api', child);
    await app.ready();
    await app.callback()(createMockContext({ path: '/api/items/42' }));
    expect(seenAfter).toEqual({ id: '42' });
    await app.close();
  });

  it('does not leak in-place params mutations from a throwing unbaked child to the error handler', async () => {
    const app = createApp();
    let errorParams: Record<string, string> | undefined;
    app.setErrorHandler((err, ctx) => {
      errorParams = { ...(ctx.params as Record<string, string>) };
      ctx.status = 500;
      ctx.json({ error: err.message });
    });
    const child = withCompileContract({
      routes(): Middleware {
        return (ctx) => {
          Object.assign(ctx.params as Record<string, string>, { leaked: 'yes' });
          throw new Error('child-boom');
        };
      },
    });
    app.route('/api', child);

    const ctx = createMockContext({ path: '/api/items' });
    await app.callback()(ctx);
    expect(errorParams).toEqual({});
    expect(ctx.status).toBe(500);
    await app.close();
  });
});
