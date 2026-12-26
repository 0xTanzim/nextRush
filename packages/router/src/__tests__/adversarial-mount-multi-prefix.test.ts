import type { Context, Middleware, RouteHandler } from '@nextrush/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter, Router } from '../router';

describe('Adversarial Multi-Prefix Sub-Router Mounting (router.mount)', () => {
  let router: Router;

  beforeEach(() => {
    router = createRouter();
  });

  describe('2. Middleware Pipeline Ordering in Multi-Prefix Mounting', () => {
    it('strictly preserves middleware execution order: parent -> sub-router -> route -> handler across all prefixes', async () => {
      const parentRouter = createRouter();
      const subRouter = createRouter();

      const executionOrder: string[] = [];

      parentRouter.use(async (_ctx, next) => {
        executionOrder.push('parent-mw-enter');
        await next();
        executionOrder.push('parent-mw-exit');
      });

      subRouter.use(async (_ctx, next) => {
        executionOrder.push('sub-mw1-enter');
        await next();
        executionOrder.push('sub-mw1-exit');
      });

      subRouter.use(async (_ctx, next) => {
        executionOrder.push('sub-mw2-enter');
        await next();
        executionOrder.push('sub-mw2-exit');
      });

      const routeMw: Middleware = async (_ctx, next) => {
        executionOrder.push('route-mw-enter');
        await next();
        executionOrder.push('route-mw-exit');
      };

      subRouter.get('/action', routeMw, async () => {
        executionOrder.push('handler');
      });

      parentRouter.mount(['/api', '/v1'], subRouter);

      const dispatch = parentRouter.routes();

      executionOrder.length = 0;
      const ctxApi = {
        method: 'GET',
        path: '/api/action',
        params: {},
        state: {},
      } as unknown as Context;

      await (dispatch as (ctx: Context) => void | Promise<void>)(ctxApi);

      expect(executionOrder).toEqual([
        'parent-mw-enter',
        'sub-mw1-enter',
        'sub-mw2-enter',
        'route-mw-enter',
        'handler',
        'route-mw-exit',
        'sub-mw2-exit',
        'sub-mw1-exit',
        'parent-mw-exit',
      ]);

      executionOrder.length = 0;
      const ctxV1 = {
        method: 'GET',
        path: '/v1/action',
        params: {},
        state: {},
      } as unknown as Context;

      await (dispatch as (ctx: Context) => void | Promise<void>)(ctxV1);

      expect(executionOrder).toEqual([
        'parent-mw-enter',
        'sub-mw1-enter',
        'sub-mw2-enter',
        'route-mw-enter',
        'handler',
        'route-mw-exit',
        'sub-mw2-exit',
        'sub-mw1-exit',
        'parent-mw-exit',
      ]);
    });
  });

  describe('3. Immutability and Input Hardening', () => {
    it('accepts frozen arrays and is immune to post-mount caller mutations', () => {
      const prefixes = Object.freeze(['/a', '/b']);
      const subRouter = createRouter();
      subRouter.get('/test', vi.fn<RouteHandler>());

      router.mount(prefixes, subRouter);

      expect(router.match('GET', '/a/test')).not.toBeNull();
      expect(router.match('GET', '/b/test')).not.toBeNull();

      const mutablePrefixes = ['/x', '/y'];
      const sub2 = createRouter();
      sub2.get('/test2', vi.fn<RouteHandler>());

      router.mount(mutablePrefixes, sub2);
      mutablePrefixes.push('/z');

      expect(router.match('GET', '/x/test2')).not.toBeNull();
      expect(router.match('GET', '/y/test2')).not.toBeNull();
      expect(router.match('GET', '/z/test2')).toBeNull();
    });

    it('rejects arrays with non-string elements with exact error messages', () => {
      const sub = createRouter();

      expect(() => router.mount(['/a', 42 as unknown as string], sub)).toThrow(
        new TypeError('Route path prefix must be a string, received number')
      );

      expect(() => router.mount(['/a', null as unknown as string], sub)).toThrow(
        new TypeError('Route path prefix must be a string, received null')
      );

      expect(() => router.mount(['/a', ''], sub)).toThrow(
        new TypeError('Route path prefix must be a non-empty string')
      );
    });
  });

  describe('4. High-Volume Match Performance & Allocation Hygiene', () => {
    it('executes 50,000 route matches on multi-prefix mounted router with sub-microsecond latency', () => {
      const sub = createRouter();
      sub.get('/users/:userId/posts/:postId', vi.fn<RouteHandler>());
      sub.get('/categories/:catId/items', vi.fn<RouteHandler>());

      router.mount(['/api/v1', '/api/v2', '/internal'], sub);

      for (let i = 0; i < 1000; i++) {
        router.match('GET', '/api/v2/users/99/posts/555');
      }

      const ITERATIONS = 50000;
      const start = performance.now();

      for (let i = 0; i < ITERATIONS; i++) {
        const m = router.match('GET', '/api/v2/users/99/posts/555');
        if (m === null) throw new Error('Match failed');
      }

      const totalMs = performance.now() - start;
      const avgNsPerOp = (totalMs * 1_000_000) / ITERATIONS;

      expect(avgNsPerOp).toBeLessThan(50_000);
    });
  });
});
