import type { RouteHandler } from '@nextrush/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter, Router } from '../router';

describe('Empirical Challenger: Deep Nesting & Route Conflicts Verification', () => {
  let router: Router;

  beforeEach(() => {
    router = createRouter();
  });

  describe('1. Deep Nesting with Multi-Prefixes Across Multiple Levels', () => {
    it('accurately compiles and dispatches a 3-level deep hierarchy where all levels use multi-prefixes', () => {
      const leafRouter = createRouter();
      const pingHandler = vi.fn<RouteHandler>();
      const userHandler = vi.fn<RouteHandler>();
      const wildcardHandler = vi.fn<RouteHandler>();

      leafRouter.get('/ping', pingHandler);
      leafRouter.get('/users/:userId', userHandler);
      leafRouter.get('/files/*', wildcardHandler);

      const childRouter = createRouter();
      childRouter.mount(['/sub1', '/sub2'], leafRouter);

      const parentRouter = createRouter();
      parentRouter.mount(['/tenantA', '/tenantB'], childRouter);

      router.mount(['/api', '/v1'], parentRouter);

      const topPrefixes = ['/api', '/v1'];
      const parentPrefixes = ['/tenantA', '/tenantB'];
      const childPrefixes = ['/sub1', '/sub2'];

      for (const top of topPrefixes) {
        for (const parent of parentPrefixes) {
          for (const child of childPrefixes) {
            const basePath = `${top}${parent}${child}`;

            const pingMatch = router.match('GET', `${basePath}/ping`);
            expect(pingMatch, `Expected match for ${basePath}/ping`).not.toBeNull();
            expect(pingMatch?.handler).toBe(pingHandler);

            const userMatch = router.match('GET', `${basePath}/users/usr_99`);
            expect(userMatch, `Expected match for ${basePath}/users/usr_99`).not.toBeNull();
            expect(userMatch?.handler).toBe(userHandler);
            expect(userMatch?.params.userId).toBe('usr_99');

            const wildMatch = router.match('GET', `${basePath}/files/images/banner.png`);
            expect(wildMatch, `Expected match for ${basePath}/files/images/banner.png`).not.toBeNull();
            expect(wildMatch?.handler).toBe(wildcardHandler);
            expect(wildMatch?.params['*']).toBe('images/banner.png');
          }
        }
      }

      expect(router.match('GET', '/api/tenantA/ping')).toBeNull();
      expect(router.match('GET', '/api/sub1/ping')).toBeNull();
      expect(router.match('GET', '/tenantA/sub1/ping')).toBeNull();
    });

    it('propagates middleware across all 4 levels in strict order: top -> parent -> child -> leaf', async () => {
      const topRouter = createRouter();
      const parentRouter = createRouter();
      const childRouter = createRouter();
      const leafRouter = createRouter();

      const sequence: string[] = [];

      topRouter.use(async (_ctx, next) => {
        sequence.push('top:enter');
        await next();
        sequence.push('top:exit');
      });

      parentRouter.use(async (_ctx, next) => {
        sequence.push('parent:enter');
        await next();
        sequence.push('parent:exit');
      });

      childRouter.use(async (_ctx, next) => {
        sequence.push('child:enter');
        await next();
        sequence.push('child:exit');
      });

      leafRouter.use(async (_ctx, next) => {
        sequence.push('leaf:enter');
        await next();
        sequence.push('leaf:exit');
      });

      leafRouter.get('/action', async () => {
        sequence.push('handler:action');
      });

      childRouter.mount(['/c1', '/c2'], leafRouter);
      parentRouter.mount(['/p1', '/p2'], childRouter);
      topRouter.mount(['/top1', '/top2'], parentRouter);
      const dispatch = topRouter.routes();

      const match = topRouter.match('GET', '/top2/p1/c2/action');
      expect(match).not.toBeNull();

      let nextFn: () => Promise<void> = () => Promise.resolve();
      const dummyCtx = {
        method: 'GET',
        path: '/top2/p1/c2/action',
        status: 200,
        responded: false,
        params: {},
        state: {},
        setNext: (fn: () => Promise<void>) => {
          nextFn = fn;
        },
        next: () => nextFn(),
        json: vi.fn<RouteHandler>(),
      } as any;
      await dispatch(dummyCtx, async () => undefined);
      expect(sequence).toEqual([
        'top:enter',
        'parent:enter',
        'child:enter',
        'leaf:enter',
        'handler:action',
        'leaf:exit',
        'child:exit',
        'parent:exit',
        'top:exit',
      ]);
    });

    it('supports multiple sibling branches in deep nesting without cross-contamination', () => {
      const authLeaf = createRouter();
      const authHandler = vi.fn<RouteHandler>();
      authLeaf.get('/token', authHandler);

      const billingLeaf = createRouter();
      const billingHandler = vi.fn<RouteHandler>();
      billingLeaf.get('/invoice', billingHandler);

      const authSub = createRouter();
      authSub.mount(['/oauth', '/saml'], authLeaf);

      const billingSub = createRouter();
      billingSub.mount(['/stripe', '/paypal'], billingLeaf);

      const v1Router = createRouter();
      v1Router.mount(['/auth', '/security'], authSub);
      v1Router.mount(['/billing', '/finance'], billingSub);

      router.mount(['/api', '/public'], v1Router);

      expect(router.match('GET', '/api/auth/oauth/token')?.handler).toBe(authHandler);
      expect(router.match('GET', '/api/security/saml/token')?.handler).toBe(authHandler);
      expect(router.match('GET', '/public/auth/oauth/token')?.handler).toBe(authHandler);
      expect(router.match('GET', '/public/security/saml/token')?.handler).toBe(authHandler);

      expect(router.match('GET', '/api/billing/stripe/invoice')?.handler).toBe(billingHandler);
      expect(router.match('GET', '/api/finance/paypal/invoice')?.handler).toBe(billingHandler);
      expect(router.match('GET', '/public/billing/stripe/invoice')?.handler).toBe(billingHandler);
      expect(router.match('GET', '/public/finance/paypal/invoice')?.handler).toBe(billingHandler);

      expect(router.match('GET', '/api/auth/stripe/invoice')).toBeNull();
      expect(router.match('GET', '/api/billing/oauth/token')).toBeNull();
    });

    it('handles root prefix ["/"] combined with other prefixes in deep hierarchy', () => {
      const leaf = createRouter();
      const leafHandler = vi.fn<RouteHandler>();
      leaf.get('/ping', leafHandler);

      const child = createRouter();
      child.mount(['/', '/sub'], leaf);

      const parent = createRouter();
      parent.mount(['/api', '/'], child);

      router.mount(['/', '/v1'], parent);

      expect(router.match('GET', '/v1/api/sub/ping')?.handler).toBe(leafHandler);
      expect(router.match('GET', '/v1/api/ping')?.handler).toBe(leafHandler);
      expect(router.match('GET', '/v1/sub/ping')?.handler).toBe(leafHandler);
      expect(router.match('GET', '/v1/ping')?.handler).toBe(leafHandler);
      expect(router.match('GET', '/api/sub/ping')?.handler).toBe(leafHandler);
      expect(router.match('GET', '/api/ping')?.handler).toBe(leafHandler);
      expect(router.match('GET', '/sub/ping')?.handler).toBe(leafHandler);
      expect(router.match('GET', '/ping')?.handler).toBe(leafHandler);
    });
  });

  describe('2. Parameter Extraction & Wildcards across Multi-Prefixes', () => {
    it('extracts multi-level parameters across all mounted prefixes', () => {
      const subRouter = createRouter();
      const handler = vi.fn<RouteHandler>();
      subRouter.get('/orgs/:orgId/teams/:teamId/members/:memberId', handler);

      const prefixes = ['/api', '/v1', '/enterprise/v2'];
      router.mount(prefixes, subRouter);

      for (const prefix of prefixes) {
        const match = router.match(
          'GET',
          `${prefix}/orgs/acme-corp/teams/backend-devs/members/usr_42`
        );
        expect(match, `Expected match for prefix ${prefix}`).not.toBeNull();
        expect(match?.handler).toBe(handler);
        expect(match?.params).toEqual({
          orgId: 'acme-corp',
          teamId: 'backend-devs',
          memberId: 'usr_42',
        });
      }
    });

    it('matches and extracts wildcards across all mounted prefixes', () => {
      const subRouter = createRouter();
      const handler = vi.fn<RouteHandler>();
      subRouter.get('/static/*', handler);

      const prefixes = ['/cdn', '/public', '/assets/cached'];
      router.mount(prefixes, subRouter);

      for (const prefix of prefixes) {
        const match1 = router.match('GET', `${prefix}/static/app.js`);
        expect(match1).not.toBeNull();
        expect(match1?.params['*']).toBe('app.js');

        const match2 = router.match('GET', `${prefix}/static/nested/deep/theme.min.css`);
        expect(match2).not.toBeNull();
        expect(match2?.params['*']).toBe('nested/deep/theme.min.css');
      }
    });

    it('combines parameters and wildcards in the same route across all mounted prefixes', () => {
      const subRouter = createRouter();
      const handler = vi.fn<RouteHandler>();
      subRouter.get('/repos/:owner/:repo/blobs/*', handler);

      const prefixes = ['/git', '/v1/git'];
      router.mount(prefixes, subRouter);

      for (const prefix of prefixes) {
        const match = router.match('GET', `${prefix}/repos/nextrush/core/blobs/main/src/index.ts`);
        expect(match).not.toBeNull();
        expect(match?.handler).toBe(handler);
        expect(match?.params.owner).toBe('nextrush');
        expect(match?.params.repo).toBe('core');
        expect(match?.params['*']).toBe('main/src/index.ts');
      }
    });

    it('preserves parameter extraction when mount prefixes contain parameters themselves', () => {
      const subRouter = createRouter();
      const handler = vi.fn<RouteHandler>();
      subRouter.get('/settings', handler);

      router.mount(['/users/:userId', '/accounts/:userId'], subRouter);

      const userMatch = router.match('GET', '/users/usr_100/settings');
      expect(userMatch).not.toBeNull();
      expect(userMatch?.handler).toBe(handler);
      expect(userMatch?.params.userId).toBe('usr_100');

      const accountMatch = router.match('GET', '/accounts/acc_200/settings');
      expect(accountMatch).not.toBeNull();
      expect(accountMatch?.handler).toBe(handler);
      expect(accountMatch?.params.userId).toBe('acc_200');
    });

    it('decodes URI-encoded values in parameters identically across all mounted prefixes', () => {
      const subRouter = createRouter();
      const handler = vi.fn<RouteHandler>();
      subRouter.get('/search/:query', handler);

      const prefixes = ['/api', '/v1'];
      router.mount(prefixes, subRouter);

      for (const prefix of prefixes) {
        const matchSpace = router.match('GET', `${prefix}/search/hello%20world`);
        expect(matchSpace?.params.query).toBe('hello world');

        const matchEmail = router.match('GET', `${prefix}/search/user%40test.com`);
        expect(matchEmail?.params.query).toBe('user@test.com');

        const matchPlus = router.match('GET', `${prefix}/search/c%2B%2B`);
        expect(matchPlus?.params.query).toBe('c++');
      }
    });
  });

  describe('3. Route Conflict Detection: True Positives vs False Positives', () => {
    describe('False Conflict Prevention (Must NOT throw)', () => {
      it('does NOT conflict when mounting distinct routes on identical multi-prefixes', () => {
        const subA = createRouter();
        subA.get('/users', vi.fn<RouteHandler>());

        const subB = createRouter();
        subB.get('/posts', vi.fn<RouteHandler>());

        expect(() => {
          router.mount(['/api', '/v1'], subA);
          router.mount(['/api', '/v1'], subB);
        }).not.toThrow();

        expect(router.match('GET', '/api/users')).not.toBeNull();
        expect(router.match('GET', '/v1/users')).not.toBeNull();
        expect(router.match('GET', '/api/posts')).not.toBeNull();
        expect(router.match('GET', '/v1/posts')).not.toBeNull();
      });

      it('does NOT conflict with sibling overlapping prefixes: ["/api", "/api/v1", "/api/v2"]', () => {
        const sub = createRouter();
        sub.get('/data', vi.fn<RouteHandler>());

        expect(() => {
          router.mount(['/api', '/api/v1', '/api/v2'], sub);
        }).not.toThrow();

        expect(router.match('GET', '/api/data')).not.toBeNull();
        expect(router.match('GET', '/api/v1/data')).not.toBeNull();
        expect(router.match('GET', '/api/v2/data')).not.toBeNull();
      });

      it('does NOT conflict when registering different HTTP methods on identical mounted paths', () => {
        const subA = createRouter();
        subA.get('/items', vi.fn<RouteHandler>());

        const subB = createRouter();
        subB.post('/items', vi.fn<RouteHandler>());

        const subC = createRouter();
        subC.delete('/items', vi.fn<RouteHandler>());

        expect(() => {
          router.mount(['/api', '/v1'], subA);
          router.mount(['/api', '/v1'], subB);
          router.mount(['/api', '/v1'], subC);
        }).not.toThrow();

        expect(router.match('GET', '/api/items')).not.toBeNull();
        expect(router.match('POST', '/api/items')).not.toBeNull();
        expect(router.match('DELETE', '/api/items')).not.toBeNull();
        expect(router.match('GET', '/v1/items')).not.toBeNull();
        expect(router.match('POST', '/v1/items')).not.toBeNull();
        expect(router.match('DELETE', '/v1/items')).not.toBeNull();
      });

      it('does NOT conflict when explicit HEAD is mounted alongside GET autoHead', () => {
        const sub = createRouter();
        sub.get('/status', vi.fn<RouteHandler>());
        sub.head('/status', vi.fn<RouteHandler>());

        expect(() => {
          router.mount(['/api', '/v1'], sub);
        }).not.toThrow();

        expect(router.match('HEAD', '/api/status')).not.toBeNull();
        expect(router.match('HEAD', '/v1/status')).not.toBeNull();
      });
    });

    describe('True Conflict Detection (MUST throw Route conflict)', () => {
      it('throws Route conflict when two sub-routers register the exact same route on the same mounted prefix', () => {
        const subA = createRouter();
        subA.get('/users', vi.fn<RouteHandler>());

        const subB = createRouter();
        subB.get('/users', vi.fn<RouteHandler>());

        router.mount(['/api', '/v1'], subA);

        expect(() => {
          router.mount(['/v1', '/v2'], subB);
        }).toThrow(/Route conflict: GET \/v1\/users is already registered/);
      });

      it('throws Route conflict when overlapping relative prefixes collide with mount prefixes', () => {
        const subA = createRouter();
        subA.get('/v2/items', vi.fn<RouteHandler>());

        const subB = createRouter();
        subB.get('/items', vi.fn<RouteHandler>());

        router.mount(['/api'], subA);

        expect(() => {
          router.mount(['/api/v2'], subB);
        }).toThrow(/Route conflict: GET \/api\/v2\/items is already registered/);
      });

      it('throws Route conflict when a directly registered route collides with a subsequently mounted route', () => {
        router.get('/api/users', vi.fn<RouteHandler>());

        const sub = createRouter();
        sub.get('/users', vi.fn<RouteHandler>());

        expect(() => {
          router.mount(['/api', '/v1'], sub);
        }).toThrow(/Route conflict: GET \/api\/users is already registered/);
      });

      it('throws Route conflict when a mounted route collides with a subsequently registered direct route', () => {
        const sub = createRouter();
        sub.get('/users', vi.fn<RouteHandler>());

        router.mount(['/api', '/v1'], sub);

        expect(() => {
          router.get('/v1/users', vi.fn<RouteHandler>());
        }).toThrow(/Route conflict: GET \/v1\/users is already registered/);
      });

      it('throws Route param name conflict when mounted sub-routers have mismatched param names at the same position', () => {
        const subA = createRouter();
        subA.get('/users/:userId', vi.fn<RouteHandler>());

        const subB = createRouter();
        subB.get('/users/:id', vi.fn<RouteHandler>());

        router.mount(['/api'], subA);

        expect(() => {
          router.mount(['/api'], subB);
        }).toThrow(/Route param name conflict at "\/api\/users\/:id": ":id" conflicts with existing ":userId"/);
      });

      it('throws Route conflict in deeply nested sub-router hierarchies when a collision occurs', () => {
        const leafA = createRouter();
        leafA.get('/health', vi.fn<RouteHandler>());

        const leafB = createRouter();
        leafB.get('/health', vi.fn<RouteHandler>());

        const midA = createRouter();
        midA.mount(['/svc1', '/svc2'], leafA);

        const midB = createRouter();
        midB.mount(['/svc2', '/svc3'], leafB);

        router.mount(['/api'], midA);

        expect(() => {
          router.mount(['/api'], midB);
        }).toThrow(/Route conflict: GET \/api\/svc2\/health is already registered/);
      });
    });
  });

  describe('4. DOD staticMask, createParam2 Prototype-Pollution Safety, Non-GET Static Fast Path & >30 Segs Fallback', () => {
    it('handles createParam2 safely with prototype-pollution keys, non-GET static+param co-dispatch, and >30-segment deep routes', async () => {
      const calls: { route: string; params: Record<string, string> }[] = [];

      router.get('/proto/:__proto__/box/:constructor', (ctx) => {
        calls.push({ route: 'proto2', params: ctx.params });
      });
      router.put('/static/cache', (ctx) => {
        calls.push({ route: 'put-static', params: ctx.params });
      });
      router.put('/items/:org/:id/status', (ctx) => {
        calls.push({ route: 'put-param2', params: ctx.params });
      });
      router.delete('/static/cache', (ctx) => {
        calls.push({ route: 'del-static', params: ctx.params });
      });

      const deepPattern =
        '/d0/d1/d2/d3/d4/d5/d6/d7/d8/d9/d10/d11/d12/d13/d14/d15/d16/d17/d18/d19/d20/d21/d22/d23/d24/d25/d26/d27/d28/d29/d30/:deepId';
      const deepPath =
        '/d0/d1/d2/d3/d4/d5/d6/d7/d8/d9/d10/d11/d12/d13/d14/d15/d16/d17/d18/d19/d20/d21/d22/d23/d24/d25/d26/d27/d28/d29/d30/val31';
      router.get(deepPattern, (ctx) => {
        calls.push({ route: 'deep32', params: ctx.params });
      });

      const mw = router.routes();
      const dispatch = (method: string, path: string) =>
        mw(
          {
            method,
            path,
            originalPath: path,
            params: {},
            status: 200,
            responded: false,
          } as never,
          async () => {},
        );

      await dispatch('GET', '/proto/evil/box/ctorVal');
      await dispatch('PUT', '/static/cache');
      await dispatch('PUT', '/items/acme/99/status');
      await dispatch('DELETE', '/static/cache');
      await dispatch('GET', deepPath);

      expect(calls[0]!.route).toBe('proto2');
      expect(Object.getPrototypeOf(calls[0]!.params)).not.toBe(Object.prototype);
      expect(Object.getOwnPropertyDescriptor(calls[0]!.params, '__proto__')?.value).toBe('evil');
      expect(calls[0]!.params['constructor']).toBe('ctorVal');
      expect(({} as Record<string, unknown>)['evil']).toBeUndefined();

      expect(calls[1]).toEqual({ route: 'put-static', params: {} });
      expect(calls[2]).toEqual({ route: 'put-param2', params: { org: 'acme', id: '99' } });
      expect(calls[3]).toEqual({ route: 'del-static', params: {} });
      expect(calls[4]).toEqual({ route: 'deep32', params: { deepId: 'val31' } });
    });
  });
});
