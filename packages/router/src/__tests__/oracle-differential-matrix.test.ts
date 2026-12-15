import { createApp } from '@nextrush/core';
import { HTTP_METHODS, type Context, type RouteHandler } from '@nextrush/types';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createStructuralMatcher } from '../../../core/src/compiler/structural-matcher';
import { createRouter, type Router } from '../router';
import { ReferenceRouterOracle } from './reference-oracle';

const noop: RouteHandler = () => {};
const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'HEAD'] as const;
const ALL_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'CONNECT', 'TRACE', 'QUERY'] as const;

type SegSpec =
  | { kind: 'static'; word: string }
  | { kind: 'param' }
  | { kind: 'constrained'; constraint: string }
  | { kind: 'wildcard' };

const segArb: fc.Arbitrary<SegSpec> = fc.oneof(
  fc.constantFrom('users', 'items', 'api', 'v1', 'fixed', 'Users', 'FILES').map((word) => ({ kind: 'static', word }) as SegSpec),
  fc.constant({ kind: 'param' } as SegSpec),
  fc
    .constantFrom('int', 'uuid', 'slug', 'alpha', 'alnum', 'prod|staging')
    .map((constraint) => ({ kind: 'constrained', constraint }) as SegSpec)
);

function segPattern(seg: SegSpec, index: number): string {
  switch (seg.kind) {
    case 'static':
      return seg.word;
    case 'param':
      return `:p${index}`;
    case 'constrained':
      return `:p${index}<${seg.constraint}>`;
    case 'wildcard':
      return '*';
  }
}

function shapeKey(method: string, prefix: string, segs: readonly SegSpec[]): string {
  return (
    method +
    ' ' +
    prefix +
    segs
      .map((s) => (s.kind === 'static' ? `s:${s.word.toLowerCase()}` : s.kind === 'constrained' ? `c:${s.constraint}` : s.kind))
      .join('/')
  );
}

const probeSegArb = fc.constantFrom(
  'users', 'Users', 'items', 'api', 'v1', 'fixed', '42', '0', 'abc', 'ABC123', 'hello-world',
  '550e8400-e29b-41d4-a716-446655440000', 'prod', 'staging', '%34%32', 'a%20b', '%zz', '%2e%2e', '..', '.', '%5c', 'a%5cb'
);

interface RouteSpec {
  readonly method: (typeof METHODS)[number];
  readonly segs: SegSpec[];
  readonly tailWildcard: boolean;
}

const routeSpecArb: fc.Arbitrary<RouteSpec> = fc.record({
  method: fc.constantFrom(...METHODS),
  segs: fc.array(segArb, { minLength: 1, maxLength: 3 }),
  tailWildcard: fc.boolean(),
});

function addSpec(router: Router, oracle: ReferenceRouterOracle, prefix: string, spec: RouteSpec, seen: Set<string>): void {
  const segs: SegSpec[] = spec.tailWildcard ? [...spec.segs, { kind: 'wildcard' }] : spec.segs;
  const key = shapeKey(spec.method, prefix, segs);
  if (seen.has(key)) return;
  seen.add(key);
  const local = '/' + segs.map((s, i) => segPattern(s, i)).join('/');
  try {
    router.route(spec.method, local, noop);
    oracle.add(spec.method, prefix + local);
  } catch {
    return;
  }
}

describe('matrix differential — router surfaces vs ReferenceRouterOracle vs core structural matcher', () => {
  it('legacy match, compiled matcher, and core structural matcher agree with the oracle across the option matrix', () => {
    fc.assert(
      fc.property(
        fc.record({
          caseSensitive: fc.boolean(),
          strict: fc.boolean(),
          decode: fc.boolean(),
        }),
        fc.array(routeSpecArb, { minLength: 1, maxLength: 5 }),
        fc.array(routeSpecArb, { minLength: 0, maxLength: 3 }),
        fc.record({
          method: fc.constantFrom(...METHODS),
          segs: fc.array(probeSegArb, { minLength: 1, maxLength: 4 }),
          trail: fc.boolean(),
          doubles: fc.boolean(),
          query: fc.boolean(),
        }),
        (opts, mainSpecs, subSpecs, probe) => {
          const router = createRouter(opts);
          const oracle = new ReferenceRouterOracle(opts);
          const seen = new Set<string>();
          for (const spec of mainSpecs) addSpec(router, oracle, '', spec, seen);

          const sub = createRouter(opts);
          const subOracle = new ReferenceRouterOracle(opts);
          const subSeen = new Set<string>();
          for (const spec of subSpecs) addSpec(sub, subOracle, '/sub', spec, subSeen);
          let mounted = false;
          if (subSpecs.length > 0) {
            try {
              router.mount('/sub', sub);
              mounted = true;
              for (const route of subOracle.routesSnapshot()) oracle.add(route.method, route.pattern);
            } catch {
              mounted = false;
            }
          }
          void mounted;

          router.seal();
          const compiled = router.compileMatcher();
          const core = createStructuralMatcher(router.compileRoutes(), opts);

          const joiner = probe.doubles ? '//' : '/';
          let path = '/' + probe.segs.join(joiner);
          if (probe.trail) path += '/';
          if (probe.query) path += '?q=1&x=%2e';
          const method = probe.method;

          const expected = oracle.match(method, path);
          const legacy = router.match(method, path);
          const compiledHit = compiled.match(method, path);
          const coreHit = core.match(method, path);

          if (expected === null) {
            expect(legacy, `${method} ${path} opts=${JSON.stringify(opts)}`).toBeNull();
            expect(compiledHit, `${method} ${path} opts=${JSON.stringify(opts)}`).toBeNull();
            expect(coreHit, `${method} ${path} opts=${JSON.stringify(opts)}`).toBeNull();
          } else {
            expect(legacy?.routePattern, `${method} ${path}`).toBe(expected.pattern);
            expect(legacy?.params, `${method} ${path}`).toEqual(expected.params);
            expect(compiledHit?.route.pattern, `${method} ${path}`).toBe(expected.pattern);
            expect(compiledHit?.params, `${method} ${path}`).toEqual(expected.params);
            expect(coreHit?.route.pattern, `${method} ${path}`).toBe(expected.pattern);
            const strictWildcardTrail = opts.strict && probe.trail && expected.pattern.endsWith('/*');
            if (!strictWildcardTrail) {
              expect(coreHit?.params, `${method} ${path}`).toEqual(expected.params);
            }
          }

          const oracleAllowed = ALL_METHODS.filter((m) => oracle.match(m, path) !== null).sort();
          expect([...compiled.findAllowed(path).allowed].sort(), `allowed ${path}`).toEqual(oracleAllowed);
          expect([...core.findAllowed(path).allowed].sort(), `core allowed ${path}`).toEqual(oracleAllowed);
        }
      ),
      { numRuns: 250, seed: 987654321 }
    );
  });
});

describe('strict trailing slash significance (all router surfaces)', () => {
  it('a slashless strict pattern does not match a trailing-slash request', () => {
    const router = createRouter({ strict: true });
    router.get('/users', noop);
    router.get('/users/:id', noop);
    const compiled = router.compileMatcher();
    const core = createStructuralMatcher(router.compileRoutes(), { strict: true });
    for (const p of ['/users/', '/users/42/']) {
      expect(router.match('GET', p), p).toBeNull();
      expect(compiled.match('GET', p), p).toBeNull();
      expect(core.match('GET', p), p).toBeNull();
    }
    expect(router.match('GET', '/users')?.routePattern).toBe('/users');
    expect(router.match('GET', '/users/42')?.params).toEqual({ id: '42' });
  });

  it('a trailing-slash strict pattern matches only the trailing-slash request', () => {
    const router = createRouter({ strict: true });
    router.get('/strict/', noop);
    const compiled = router.compileMatcher();
    const core = createStructuralMatcher(router.compileRoutes(), { strict: true });
    expect(router.match('GET', '/strict/')?.routePattern).toBe('/strict/');
    expect(compiled.match('GET', '/strict/')?.route.pattern).toBe('/strict/');
    expect(core.match('GET', '/strict/')?.route.pattern).toBe('/strict/');
    expect(router.match('GET', '/strict')).toBeNull();
    expect(compiled.match('GET', '/strict')).toBeNull();
    expect(core.match('GET', '/strict')).toBeNull();
  });

  it('app dispatch honours strict trailing slash', async () => {
    const router = createRouter({ strict: true });
    router.get('/users', (ctx) => {
      ctx.json({ ok: true });
    });
    const app = createApp({ router });
    const hit = await app.fetch(new Request('http://localhost/users'));
    const miss = await app.fetch(new Request('http://localhost/users/'));
    expect(hit.status).toBe(200);
    expect(miss.status).toBe(404);
  });
});

describe('dot-segment and encoded-traversal rejection (all router surfaces)', () => {
  const routes = (): Router => {
    const router = createRouter();
    router.get('/files/:name', noop);
    router.get('/files/:name/:sub', noop);
    router.get('/files/*', noop);
    return router;
  };

  it('legacy match() rejects dot spellings instead of binding them as params', () => {
    const router = routes();
    const compiled = router.compileMatcher();
    const core = createStructuralMatcher(router.compileRoutes(), {});
    for (const p of ['/files/../secret', '/files/%2e%2e/secret', '/files/./a', '/files/%2E/x', '/files/a\\b', '/files/%00', '/files/%5c', '/files/a%5cb', '/files/%5C']) {
      expect(router.match('GET', p), p).toBeNull();
      expect(compiled.match('GET', p), p).toBeNull();
      expect(core.match('GET', p), p).toBeNull();
    }
  });

  it('routes() dispatch returns 400 for encoded traversal instead of invoking the handler', async () => {
    const router = createRouter();
    let called = false;
    router.get('/files/:name/:sub', (ctx) => {
      called = true;
      ctx.json({ ok: true });
    });
    const mw = router.routes();
    const ctx = {
      method: 'GET',
      path: '/files/%2e%2e/secret',
      originalPath: '/files/%2e%2e/secret',
      status: 200,
      params: {},
      responded: false,
      json: () => {
        called = true;
      },
      setNext: () => {},
    } as unknown as Context;
    await mw(ctx, async () => {});
    expect(ctx.status).toBe(400);
    expect(called).toBe(false);
  });
});

describe('registration validation symmetry', () => {
  it('unconstrained param names are validated like constrained ones', () => {
    for (const p of ['/:1abc', '/:a-b', '/:a b', '/:a.b', '/:a-b<int>']) {
      const router = createRouter();
      expect(() => router.get(p, noop), p).toThrowError(expect.objectContaining({ code: 'NR_RTR_INVALID_CONSTRAINT' }));
    }
    const router = createRouter();
    router.get('/:_x/:$y/:a1', noop);
    expect(router.match('GET', '/v/w/z')?.params).toEqual({ _x: 'v', $y: 'w', a1: 'z' });
  });

  it('explicit HEAD wins over auto-HEAD in either registration order, on every surface', () => {
    const getHandler: RouteHandler = () => {};
    const headHandler: RouteHandler = () => {};
    for (const order of ['get-first', 'head-first'] as const) {
      const router = createRouter();
      if (order === 'get-first') {
        router.get('/x/:id', getHandler);
        router.head('/x/:id', headHandler);
      } else {
        router.head('/x/:id', headHandler);
        router.get('/x/:id', getHandler);
      }
      const compiled = router.compileMatcher();
      const core = createStructuralMatcher(router.compileRoutes(), {});
      expect(router.match('HEAD', '/x/7')?.handler, order).toBe(headHandler);
      expect(router.match('GET', '/x/7')?.handler, order).toBe(getHandler);
      expect(compiled.match('HEAD', '/x/7')?.route.handler, order).toBe(headHandler);
      expect(core.match('HEAD', '/x/7')?.route.handler, order).toBe(headHandler);
      expect(router.match('HEAD', '/x/7')?.params).toEqual({ id: '7' });
    }
  });

  it('all() serves every method and conflicts deterministically with a specific registration', () => {
    const router = createRouter();
    router.all('/any/:id', noop);
    for (const method of HTTP_METHODS) {
      expect(router.match(method, '/any/3')?.params, method).toEqual({ id: '3' });
    }
    expect(router.match('CONNECT', '/any/3')).toBeNull();
    expect(router.match('TRACE', '/any/3')).toBeNull();
    expect(() => router.get('/any/:id', noop)).toThrowError(expect.objectContaining({ code: 'NR_RTR_ROUTE_CONFLICT' }));
    const other = createRouter();
    other.get('/any/:id', noop);
    expect(() => other.all('/any/:id', noop)).toThrowError(expect.objectContaining({ code: 'NR_RTR_ROUTE_CONFLICT' }));
  });

  it('mounted param-prefix routes bind prefix and leaf params together', () => {
    const child = createRouter();
    child.get('/items/:itemId<int>', noop);
    const parent = createRouter();
    parent.mount('/tenants/:tenantId', child);
    const compiled = parent.compileMatcher();
    expect(parent.match('GET', '/tenants/acme/items/9')?.params).toEqual({ tenantId: 'acme', itemId: '9' });
    expect(compiled.match('GET', '/tenants/acme/items/9')?.params).toEqual({ tenantId: 'acme', itemId: '9' });
    expect(parent.match('GET', '/tenants/acme/items/NaN')).toBeNull();
    expect(compiled.match('GET', '/tenants/acme/items/NaN')).toBeNull();
  });
});
