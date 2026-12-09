import type { Middleware, RouteHandler } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { matchRoute } from '../match-route';
import { compileExecutor, createNode, NodeType, type HandlerEntry, type StaticRouteMap } from '../segment-trie';
import { createRouter } from '../router';

const noop: RouteHandler = async () => {};

describe('HP-10 — single RouteMatch allocation', () => {
  it('matchRoute attaches routerMiddleware to its own returned object (param walk)', () => {
    const root = createNode('');
    const users = createNode('users');
    root.children.set('users', users);
    const idNode = createNode(':id', NodeType.PARAM);
    idNode.paramName = 'id';
    users.paramChild = idNode;
    const executor = compileExecutor(noop, []);
    idNode.handlers.set('GET', { handler: noop, middleware: [], executor });

    const routerMiddleware: Middleware[] = [async (_ctx, next) => next?.()];
    const match = matchRoute(
      'GET',
      '/users/42',
      root,
      new Map() as StaticRouteMap,
      true,
      false,
      false,
      true,
      routerMiddleware
    );

    expect(match).not.toBeNull();
    expect(match?.handler).toBe(noop);
    expect(match?.executor).toBe(executor);
    expect(match?.params).toEqual({ id: '42' });
    expect(match?.middleware).toBe(routerMiddleware);
  });

  it('matchRoute attaches routerMiddleware on the static fast path too', () => {
    const root = createNode('');
    const executor = compileExecutor(noop, []);
    const staticRoutes: StaticRouteMap = new Map([
      ['GET', new Map<string, HandlerEntry>([['/s', { handler: noop, middleware: [], executor }]])],
    ]);
    const routerMiddleware: Middleware[] = [async (_ctx, next) => next?.()];

    const match = matchRoute('GET', '/s', root, staticRoutes, false, false, false, true, routerMiddleware);

    expect(match?.handler).toBe(noop);
    expect(match?.middleware).toBe(routerMiddleware);
  });

  it('Router.match attaches the SAME routerMiddleware array on every match (attached once, not rebuilt)', () => {
    const mw: Middleware = async (_ctx, next) => next?.();
    const router = createRouter();
    router.use(mw);
    router.get('/x', noop);
    router.get('/y/:id', noop);

    const m1 = router.match('GET', '/x');
    const m2 = router.match('GET', '/y/7');

    expect(m1?.middleware).toBe(m2?.middleware);
    expect(m1?.middleware).toContain(mw);
  });
});
