import type { RouteHandler } from '@nextrush/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter, Router } from '../router';

describe('Multi-Prefix Sub-Router Mounting (router.mount)', () => {
  let router: Router;

  beforeEach(() => {
    router = createRouter();
  });

  describe('Feature 1: Multi-prefix mounting and route resolution', () => {
    it('mounts sub-router routes across multiple prefixes simultaneously', () => {
      const subRouter = createRouter();
      const handler = vi.fn();
      subRouter.get('/users', handler);

      router.mount(['/api', '/v1'], subRouter);

      const matchApi = router.match('GET', '/api/users');
      expect(matchApi).not.toBeNull();
      expect(matchApi?.handler).toBe(handler);

      const matchV1 = router.match('GET', '/v1/users');
      expect(matchV1).not.toBeNull();
      expect(matchV1?.handler).toBe(handler);
    });

    it('preserves route parameters across all mounted prefixes', () => {
      const subRouter = createRouter();
      subRouter.get('/users/:userId/posts/:postId', vi.fn<RouteHandler>());

      router.mount(['/api', '/v1'], subRouter);

      const matchApi = router.match('GET', '/api/users/42/posts/100');
      expect(matchApi).not.toBeNull();
      expect(matchApi?.params.userId).toBe('42');
      expect(matchApi?.params.postId).toBe('100');

      const matchV1 = router.match('GET', '/v1/users/99/posts/200');
      expect(matchV1).not.toBeNull();
      expect(matchV1?.params.userId).toBe('99');
      expect(matchV1?.params.postId).toBe('200');
    });

    it('preserves multiple HTTP methods across all prefixes', () => {
      const subRouter = createRouter();
      const getFn = vi.fn();
      const postFn = vi.fn();
      const deleteFn = vi.fn();

      subRouter.get('/resource', getFn);
      subRouter.post('/resource', postFn);
      subRouter.delete('/resource', deleteFn);

      router.mount(['/api', '/v1'], subRouter);

      for (const prefix of ['/api', '/v1']) {
        expect(router.match('GET', `${prefix}/resource`)?.handler).toBe(getFn);
        expect(router.match('POST', `${prefix}/resource`)?.handler).toBe(postFn);
        expect(router.match('DELETE', `${prefix}/resource`)?.handler).toBe(deleteFn);
      }
    });

    it('supports chaining mount calls', () => {
      const sub1 = createRouter();
      sub1.get('/foo', vi.fn<RouteHandler>());

      const sub2 = createRouter();
      sub2.get('/bar', vi.fn<RouteHandler>());

      router
        .mount(['/a', '/b'], sub1)
        .mount(['/c', '/d'], sub2);

      expect(router.match('GET', '/a/foo')).not.toBeNull();
      expect(router.match('GET', '/b/foo')).not.toBeNull();
      expect(router.match('GET', '/c/bar')).not.toBeNull();
      expect(router.match('GET', '/d/bar')).not.toBeNull();
    });

    it('supports readonly string arrays', () => {
      const prefixes: readonly string[] = Object.freeze(['/v1', '/v2'] as const);
      const subRouter = createRouter();
      subRouter.get('/ping', vi.fn<RouteHandler>());

      router.mount(prefixes, subRouter);

      expect(router.match('GET', '/v1/ping')).not.toBeNull();
      expect(router.match('GET', '/v2/ping')).not.toBeNull();
    });
  });

  describe('Feature 2: Empty prefix array guard', () => {
    it('throws descriptive Error when empty array is passed to mount()', () => {
      const subRouter = createRouter();

      expect(() => {
        router.mount([], subRouter);
      }).toThrow('router.mount() requires at least one path prefix when an array is provided');
    });

    it('does not register any routes when empty array throws', () => {
      const subRouter = createRouter();
      subRouter.get('/test', vi.fn<RouteHandler>());

      expect(() => router.mount([], subRouter)).toThrow();
      expect(router.compileRoutes().length).toBe(0);
    });
  });

  describe('Feature 3: Type validation', () => {
    it('throws TypeError when array element is null', () => {
      const subRouter = createRouter();
      expect(() => {
        router.mount(['/api', null as unknown as string], subRouter);
      }).toThrow(new TypeError('Route path prefix must be a string, received null'));
    });

    it('throws TypeError when prefix is not a string or array', () => {
      const subRouter = createRouter();
      expect(() => {
        router.mount(123 as unknown as string, subRouter);
      }).toThrow(
        new TypeError('Route path prefix must be a string or array of strings, received number')
      );
    });

    it('throws TypeError when router is not a Router instance', () => {
      expect(() => {
        router.mount('/api', {} as unknown as Router);
      }).toThrow(new TypeError('router.mount() requires a Router instance'));

      expect(() => {
        router.mount(['/api', '/v1'], null as unknown as Router);
      }).toThrow(new TypeError('router.mount() requires a Router instance'));
    });
  });

  describe('Feature 4: Prefix normalization & root mount in array', () => {
    it('normalizes prefixes with trailing slashes and lacking leading slashes', () => {
      const subRouter = createRouter();
      subRouter.get('/health', vi.fn<RouteHandler>());

      router.mount(['api/', 'v1/'], subRouter);

      expect(router.match('GET', '/api/health')).not.toBeNull();
      expect(router.match('GET', '/v1/health')).not.toBeNull();
    });

    it('supports root mount alongside prefixes in array (e.g. ["/api", "/"])', () => {
      const subRouter = createRouter();
      const handler = vi.fn();
      subRouter.get('/status', handler);

      router.mount(['/api', '/'], subRouter);

      const matchApi = router.match('GET', '/api/status');
      expect(matchApi).not.toBeNull();
      expect(matchApi?.handler).toBe(handler);

      const matchRoot = router.match('GET', '/status');
      expect(matchRoot).not.toBeNull();
      expect(matchRoot?.handler).toBe(handler);
    });

    it('carries sub-router middleware to each mounted prefix', async () => {
      const subRouter = createRouter();
      const executed: string[] = [];

      subRouter.use(async (_ctx, next) => {
        executed.push('sub-middleware');
        await next();
      });

      subRouter.get('/test', async (ctx) => {
        executed.push(`handler:${ctx.path}`);
      });

      router.mount(['/api', '/v1'], subRouter);

      const routes = router.compileRoutes().filter((r) => !r.autoHead);
      expect(routes.length).toBe(2);

      const matchApi = router.match('GET', '/api/test');
      expect(matchApi).not.toBeNull();
      const dispatchCtx = (path: string) =>
        ({
          method: 'GET',
          path,
          status: 200,
          responded: false,
          params: {},
          state: {},
          setNext: () => undefined,
          json: vi.fn(),
        }) as any;
      await router.routes()(dispatchCtx('/api/test'), async () => undefined);
      expect(executed).toEqual(['sub-middleware', 'handler:/test']);

      executed.length = 0;
      const matchV1 = router.match('GET', '/v1/test');
      expect(matchV1).not.toBeNull();
      await router.routes()(dispatchCtx('/v1/test'), async () => undefined);
      expect(executed).toEqual(['sub-middleware', 'handler:/test']);
    });
  });

  describe('Feature 6: Segment boundary isolation', () => {
    it('does not match prefix substring on segment boundary collision (/api vs /apigateway)', () => {
      const subRouter = createRouter();
      subRouter.get('/users', vi.fn<RouteHandler>());

      router.mount(['/api', '/v1'], subRouter);

      expect(router.match('GET', '/api/users')).not.toBeNull();
      expect(router.match('GET', '/apigateway/users')).toBeNull();
      expect(router.match('GET', '/api-extra/users')).toBeNull();
    });
  });

  describe('Feature 7: router.use() parity with multi-prefix', () => {
    it('supports array of prefixes in router.use(prefixes, subRouter)', () => {
      const subRouter = createRouter();
      const handler = vi.fn();
      subRouter.get('/info', handler);

      router.use(['/api', '/v1'], subRouter);

      expect(router.match('GET', '/api/info')?.handler).toBe(handler);
      expect(router.match('GET', '/v1/info')?.handler).toBe(handler);
    });

    it('throws error when router.use(prefixes) is called without second Router argument', () => {
      expect(() => {
        router.use(['/api', '/v1']);
      }).toThrow(/router.use\(prefixes, ...\) requires a Router instance as the second argument/);
    });
  });

  describe('Route introspection across multi-prefix', () => {
    it('registers introspection rows under each mounted prefix', () => {
      const subRouter = createRouter();
      subRouter.get('/a', vi.fn<RouteHandler>());
      subRouter.post('/b', vi.fn<RouteHandler>());

      router.mount(['/api', '/v1'], subRouter);

      const routes = router.compileRoutes().filter((r) => !r.autoHead);
      expect(routes.length).toBe(4);

      const paths = routes.map((r) => `${r.method} ${r.pattern}`).sort();
      expect(paths).toEqual([
        'GET /api/a',
        'GET /v1/a',
        'POST /api/b',
        'POST /v1/b',
      ]);
    });
  });
});
