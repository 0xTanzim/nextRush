import type { Context, Middleware } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import type { Routable } from '../application-types';
import { createMockContext } from './_shared/create-mock-context';

const ORIGINAL_PATH = Symbol.for('nextrush.originalPath');
const ROUTE_PREFIX = Symbol.for('nextrush.routePrefix');

type Snapshot = { original: unknown; prefix: unknown; path: string };

function snap(ctx: Context): Snapshot {
  const state = ctx.state as Record<symbol, unknown>;
  return { original: state[ORIGINAL_PATH], prefix: state[ROUTE_PREFIX], path: ctx.path };
}

function fallThroughRouter(onEnter?: (ctx: Context) => void, afterNext?: (ctx: Context) => void): Routable {
  return {
    routes(): Middleware {
      return async (ctx, next) => {
        onEnter?.(ctx);
        await next();
        afterNext?.(ctx);
      };
    },
  };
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
    const inner: Routable = {
      routes(): Middleware {
        return async (ctx) => {
          events.inner = snap(ctx);
        };
      },
    };
    const outer: Routable = {
      routes(): Middleware {
        return async (ctx, next) => {
          events.outerBefore = snap(ctx);
          await next();
          events.outerAfter = snap(ctx);
        };
      },
    };
    app.route('/a', outer);
    app.route('/a/b', inner);

    await app.callback()(createMockContext({ path: '/a/b/c' }));

    expect(events.outerBefore).toEqual({ original: '/a/b/c', prefix: '/a', path: '/b/c' });
    expect(events.inner).toEqual({ original: '/a/b/c', prefix: '/a/b', path: '/c' });
    expect(events.outerAfter).toEqual(events.outerBefore);
  });

  it('a failure past next() leaves the outside view: full path and no mount state', async () => {
    const app = createApp();
    const boom: Routable = {
      routes(): Middleware {
        return () => {
          throw new Error('boom');
        };
      },
    };
    let outerAfter: Snapshot | undefined;
    const outer: Routable = {
      routes(): Middleware {
        return async (ctx, next) => {
          try {
            await next();
          } catch {
            outerAfter = snap(ctx);
          }
        };
      },
    };
    app.route('/a', outer);
    app.route('/a/b', boom);

    await app.callback()(createMockContext({ path: '/a/b/c' }));

    expect(outerAfter).toEqual({ original: undefined, prefix: undefined, path: '/a/b/c' });
  });
});
