import { describe, expect, it } from 'vitest';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { DISPATCH_SETTLED_SYNC } from '@nextrush/stage-meta';
import type { Context, DispatchMarkerCarrier } from '@nextrush/types';
import { createCompiledRoutesMiddleware } from '../dispatch';
import { createNode, type StaticRouteMap } from '../segment-trie';
import { createRouterState, resolveRouterOptions } from '../state';

function createMissMiddleware() {
  const staticRoutes: StaticRouteMap = new Map();
  const state = createRouterState(
    createNode(''),
    resolveRouterOptions({}),
    staticRoutes,
    []
  );
  return createCompiledRoutesMiddleware(state);
}

function makeContext(path = '/unknown'): Context & DispatchMarkerCarrier {
  return {
    method: 'GET',
    path,
    status: 200,
    responded: false,
    headers: {},
    params: {},
    state: {},
    setNext: () => undefined,
  } as unknown as Context & DispatchMarkerCarrier;
}

describe('routes middleware — synchronous settlement on miss / 400', () => {
  it('marks DISPATCH_SETTLED_SYNC when a miss occurs with no next()', async () => {
    const mw = createMissMiddleware();
    const ctx = makeContext();

    await (mw as (ctx: Context) => void | Promise<void>)(ctx);

    expect(ctx.status).toBe(404);
    expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
  });

  it('marks DISPATCH_SETTLED_SYNC when a miss occurs and next() settles synchronously', async () => {
    const mw = createMissMiddleware();
    const ctx = makeContext();
    const next = () => RESOLVED_PROMISE;

    await mw(ctx, next);

    expect(ctx.status).toBe(404);
    expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
  });

  it('marks DISPATCH_SETTLED_SYNC when a miss occurs and next() returns void', async () => {
    const mw = createMissMiddleware();
    const ctx = makeContext();
    const next = (() => undefined) as unknown as () => Promise<void>;

    await mw(ctx, next);

    expect(ctx.status).toBe(404);
    expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
  });

  it('does NOT mark DISPATCH_SETTLED_SYNC when next() returns a pending promise', async () => {
    const mw = createMissMiddleware();
    const ctx = makeContext();
    const next = async () => {
      await new Promise((r) => setTimeout(r, 10));
    };

    await mw(ctx, next);

    expect(ctx.status).toBe(404);
    expect(ctx[DISPATCH_SETTLED_SYNC]).toBeUndefined();
  });

  it('marks DISPATCH_SETTLED_SYNC when a request is rejected with 400 for dot segments', async () => {
    const mw = createMissMiddleware();
    const ctx = makeContext('/files/../admin');

    await (mw as (ctx: Context) => void | Promise<void>)(ctx);

    expect(ctx.status).toBe(400);
    expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
  });
});
