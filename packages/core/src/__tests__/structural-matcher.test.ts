import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  INSPECT_PROVIDER,
  StageKind,
  type CompiledRouteIR,
  type Context,
  type HttpMethod,
  type Middleware,
  type ParamConstraintIR,
  type Router,
} from '@nextrush/types';
import { createApp } from '../application.js';
import { createStructuralMatcher, hasUnsafeDotSeg, type StructuralMatcherOptions } from '../compiler/structural-matcher.js';
import { createMockContext } from './_shared/create-mock-context.js';

function makeCtx(path: string, originalPath = path): Context {
  return {
    method: 'GET',
    path,
    originalPath,
    params: {},
    status: 200,
    responded: false,
  } as unknown as Context;
}

function makeRoute(
  id: number,
  method: HttpMethod,
  pattern: string,
  opts?: Partial<CompiledRouteIR>
): CompiledRouteIR {
  const handler = ((ctx: Context) => {
    ctx.body = pattern;
  }) as unknown as Middleware;
  return {
    id,
    method,
    pattern,
    staticSegments: opts?.staticSegments ?? [],
    params: opts?.params ?? [],
    isWildcard: opts?.isWildcard ?? pattern.endsWith('*'),
    allowHeader: opts?.allowHeader ?? method,
    caps: 0,
    executionTier: 'tier1-direct',
    stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }],
    handler: handler as unknown as CompiledRouteIR['handler'],
    autoHead: false,
    ...opts,
  };
}

describe('createStructuralMatcher', () => {
  it('matches root, static, param, regex-suffixed derived, and wildcard routes with dot-segment guard', () => {
    const routes: CompiledRouteIR[] = [
      makeRoute(2, 'GET', '/', { staticSegments: [] }),
      makeRoute(3, 'GET', '/users/me', { staticSegments: ['users', 'me'] }),
      makeRoute(4, 'GET', '/users/:id', { staticSegments: [] }),
      makeRoute(5, 'GET', '/orders/:orderId(\\d+)/items/:itemId', { staticSegments: [] }),
      makeRoute(6, 'GET', '/files/*', { staticSegments: [], isWildcard: false }),
      makeRoute(7, 'POST', '/users/:id', { staticSegments: ['users', null], params: [{ name: 'id', segmentIndex: 1 }] }),
      makeRoute(8, 'ALL' as HttpMethod, '/any/*', { staticSegments: ['any', null] }),
      makeRoute(1, 'GET', '/overflow', { staticSegments: ['overflow'] }),
    ];
    const matcher = createStructuralMatcher(routes);
    const matchId = matcher.matchRouteId!;

    const rootCtx = makeCtx('/');
    expect(matchId('GET', '/', rootCtx)).toBe(2);
    expect(rootCtx.path).toBe('/');

    const staticCtx = makeCtx('//USERS//ME/?q=1');
    expect(matchId('GET', '//USERS//ME/?q=1', staticCtx)).toBe(3);
    expect(staticCtx.path).toBe('/users/me');
    expect(staticCtx.originalPath).toBe('//USERS//ME/?q=1');

    const headStaticCtx = makeCtx('/users/me/');
    expect(matchId('HEAD', '/users/me/', headStaticCtx)).toBe(3);

    const paramCtx = makeCtx('/Users/Alice%20Smith');
    expect(matchId('GET', '/Users/Alice%20Smith', paramCtx)).toBe(4);
    expect(Object.getPrototypeOf(paramCtx.params)).toBeNull();
    expect(paramCtx.params).toEqual({ id: 'Alice Smith' });

    const malformedCtx = makeCtx('/users/%ZZ%2F');
    expect(matchId('GET', '/users/%ZZ%2F', malformedCtx)).toBe(4);
    expect(malformedCtx.params).toEqual({ id: '%ZZ%2F' });

    const derivedCtx = makeCtx('/orders/42/items/99');
    expect(matchId('GET', '/orders/42/items/99', derivedCtx)).toBe(5);
    expect(derivedCtx.params).toEqual({ orderId: '42', itemId: '99' });

    const wcCtx = makeCtx('/files/docs/v1/guide%20final.pdf');
    expect(matchId('GET', '/files/docs/v1/guide%20final.pdf', wcCtx)).toBe(6);
    expect(wcCtx.params).toEqual({ '*': 'docs/v1/guide final.pdf' });

    const allCtx = makeCtx('/any/sub/path');
    expect(matchId('DELETE', '/any/sub/path', allCtx)).toBe(8);
    expect(allCtx.params).toEqual({ '*': 'sub/path' });

    expect(matchId('GET', '/users/../secret', makeCtx('/users/../secret'))).toBe(-2);
    expect(matchId('GET', '/users/%2e%2e/secret', makeCtx('/users/%2e%2e/secret'))).toBe(-2);
    expect(matchId('GET', '/api/%00%ff/secret', makeCtx('/api/%00%ff/secret'))).toBe(-2);
    expect(matchId('GET', '/api/%c0%ae%c0%ae/secret', makeCtx('/api/%c0%ae%c0%ae/secret'))).toBe(-2);
    expect(matchId('GET', '/api/%c1%9c/secret', makeCtx('/api/%c1%9c/secret'))).toBe(-2);
    expect(matchId('GET', '/unknown/path', makeCtx('/unknown/path'))).toBe(-1);
    expect(matchId('GET', '/overflow', makeCtx('/overflow'))).toBe(-3);

    expect(matcher.match('GET', '/users/../secret')).toBeNull();
    expect(matcher.match('GET', '/api/%00%ff/secret')).toBeNull();
    expect(matcher.match('GET', '/api/%c0%ae%c0%ae/secret')).toBeNull();
    expect(matcher.match('GET', '/api/%c1%9c/secret')).toBeNull();
    expect(matcher.match('GET', '/files/a/b')?.route.id).toBe(6);

    const allowed = matcher.findAllowed('/users/42');
    expect(allowed.allowed).toEqual(['GET', 'POST']);
    expect(allowed.allowHeader).toBe('GET, POST');
    expect(matcher.findAllowed('/users/../42')).toEqual({ allowed: [], allowHeader: '' });
  });

  it('prefers static over param over wildcard regardless of registration order', () => {
    fc.assert(
      fc.property(fc.shuffledSubarray([0, 1, 2], { minLength: 3, maxLength: 3 }), (order) => {
        const specs: CompiledRouteIR[] = [
          makeRoute(2, 'GET', '/a/*', { staticSegments: ['a', null], isWildcard: true }),
          makeRoute(3, 'GET', '/a/:id', { staticSegments: ['a', null], params: [{ name: 'id', segmentIndex: 1 }] }),
          makeRoute(4, 'GET', '/a/exact', { staticSegments: ['a', 'exact'] }),
        ];
        const ordered = order.map((idx) => specs[idx]!);
        const matcher = createStructuralMatcher(ordered);

        expect(matcher.match('GET', '/a/exact')?.route.id).toBe(4);
        expect(matcher.match('GET', '/a/other')?.route.id).toBe(3);
        expect(matcher.match('GET', '/a/one/two')?.route.id).toBe(2);
      }),
      { numRuns: 30, seed: 20261214 }
    );
  });

  it('enforces parameter constraints and router matching options (caseSensitive, strict, decode)', () => {
    const constrainedRoutes: CompiledRouteIR[] = [
      makeRoute(2, 'GET', '/orders/:orderId<int>', {
        staticSegments: ['orders', null],
        params: [{ name: 'orderId', segmentIndex: 1, constraint: { kind: 'int', raw: 'int' } }],
      }),
      makeRoute(3, 'GET', '/env/:mode<prod|staging>', {
        staticSegments: ['env', null],
        params: [{ name: 'mode', segmentIndex: 1, constraint: { kind: 'enum', raw: 'prod|staging', values: ['prod', 'staging'] } }],
      }),
      makeRoute(4, 'GET', '/regex/:num(\\d+)', { staticSegments: [] }),
    ];

    const cMatcher = createStructuralMatcher(constrainedRoutes);
    expect(cMatcher.match('GET', '/orders/42')?.route.id).toBe(2);
    expect(cMatcher.match('GET', '/orders/abc')).toBeNull();
    expect(cMatcher.findAllowed('/orders/abc')).toEqual({ allowed: [], allowHeader: '' });
    expect(cMatcher.match('GET', '/env/prod')?.route.id).toBe(3);
    expect(cMatcher.match('GET', '/env/dev')).toBeNull();
    expect(cMatcher.match('GET', '/regex/123')?.route.id).toBe(4);
    expect(cMatcher.match('GET', '/regex/xyz')).toBeNull();

    const optRoutes: CompiledRouteIR[] = [
      makeRoute(2, 'GET', '/CaseExact/:name', {
        staticSegments: ['CaseExact', null],
        params: [{ name: 'name', segmentIndex: 1 }],
      }),
      makeRoute(3, 'GET', '/strict/', { staticSegments: ['strict'] }),
    ];
    const strictCaseMatcher = createStructuralMatcher(optRoutes, {
      caseSensitive: true,
      strict: true,
      decode: false,
    });
    const ctxExact = makeCtx('/CaseExact/Alice%20Smith');
    expect(strictCaseMatcher.matchRouteId!('GET', '/CaseExact/Alice%20Smith', ctxExact)).toBe(2);
    expect(ctxExact.path).toBe('/CaseExact/Alice%20Smith');
    expect(ctxExact.params).toEqual({ name: 'Alice%20Smith' });
    expect(strictCaseMatcher.match('GET', '/caseexact/Alice')).toBeNull();
    expect(strictCaseMatcher.match('GET', '/strict/')).not.toBeNull();
    expect(strictCaseMatcher.match('GET', '/strict')).toBeNull();
  });

  it('matches spec oracle across random (caseSensitive, strict, decode) and constrained routes (fast-check)', () => {
    const specCheckConstraint = (c: ParamConstraintIR, val: string): boolean => {
      switch (c.kind) {
        case 'int':
          return /^\d{1,20}$/.test(val);
        case 'uuid':
          return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(val);
        case 'slug':
          return /^[a-z0-9-]+$/.test(val);
        case 'alpha':
          return /^[a-zA-Z]+$/.test(val);
        case 'alnum':
          return /^[a-zA-Z0-9]+$/.test(val);
        case 'enum':
          return (c.values ?? []).includes(val);
      }
    };

    const oracleResolve = (
      routes: readonly CompiledRouteIR[],
      opts: StructuralMatcherOptions,
      method: HttpMethod,
      rawPath: string
    ): { id: number; params: Record<string, string> } | 'dot' | null => {
      const qIdx = rawPath.indexOf('?');
      const rawNoQ = qIdx === -1 ? rawPath : rawPath.slice(0, qIdx);
      if (hasUnsafeDotSeg(rawNoQ)) return 'dot';

      const cs = opts.caseSensitive === true;
      const strict = opts.strict === true;
      const decode = opts.decode !== false;
      const collapsed = rawNoQ.replace(/\/{2,}/g, '/') || '/';
      const norm = !strict && collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
      const hasTrail = norm.length > 1 && norm.endsWith('/');
      const stripped = hasTrail ? norm.slice(0, -1) : norm;
      const segs = stripped === '/' ? [] : stripped.slice(1).split('/');

      let best: { id: number; rank: number; score: number; params: Record<string, string> } | undefined;
      for (const r of routes) {
        const rank = r.method === method ? 3 : method === 'HEAD' && r.method === 'GET' ? 2 : (r.method as string) === 'ALL' ? 1 : 0;
        if (rank === 0) continue;
        if (strict && r.pattern !== '/' && !r.isWildcard && hasTrail !== r.pattern.endsWith('/')) continue;
        if (r.isWildcard) {
          if (segs.length < r.staticSegments.length) continue;
        } else if (segs.length !== r.staticSegments.length) {
          continue;
        }

        const params: Record<string, string> = Object.create(null) as Record<string, string>;
        let score = 0;
        let ok = true;
        let pIdx = 0;
        for (let i = 0; i < r.staticSegments.length; i++) {
          const lit = r.staticSegments[i];
          if (lit === null || lit === undefined) {
            if (r.isWildcard && i === r.staticSegments.length - 1) {
              const rawRest = segs.slice(i).join('/');
              try {
                params['*'] = decode ? decodeURIComponent(rawRest) : rawRest;
              } catch {
                params['*'] = rawRest;
              }
              score += 1;
              break;
            }
            const pd = r.params[pIdx++];
            let val = segs[i]!;
            if (decode) {
              try {
                val = decodeURIComponent(val);
              } catch {
                val = segs[i]!;
              }
            }
            if (pd?.constraint !== undefined && !specCheckConstraint(pd.constraint, val)) {
              ok = false;
              break;
            }
            if (pd !== undefined) params[pd.name] = val;
            score += pd?.constraint !== undefined ? 20 : 10;
          } else {
            const cmp = cs ? segs[i]! === lit : segs[i]!.toLowerCase() === lit.toLowerCase();
            if (!cmp) {
              ok = false;
              break;
            }
            score += 100;
          }
        }
        if (ok && (best === undefined || rank > best.rank || (rank === best.rank && score > best.score))) {
          best = { id: r.id, rank, score, params };
        }
      }
      return best === undefined ? null : { id: best.id, params: best.params };
    };

    const routes: CompiledRouteIR[] = [
      makeRoute(2, 'GET', '/Items/Exact', { staticSegments: ['Items', 'Exact'] }),
      makeRoute(3, 'GET', '/Items/:id<int>', {
        staticSegments: ['Items', null],
        params: [{ name: 'id', segmentIndex: 1, constraint: { kind: 'int', raw: 'int' } }],
      }),
      makeRoute(4, 'GET', '/Items/:slug<slug>', {
        staticSegments: ['Items', null],
        params: [{ name: 'slug', segmentIndex: 1, constraint: { kind: 'slug', raw: 'slug' } }],
      }),
      makeRoute(5, 'GET', '/uuids/:uid<uuid>', {
        staticSegments: ['uuids', null],
        params: [{ name: 'uid', segmentIndex: 1, constraint: { kind: 'uuid', raw: 'uuid' } }],
      }),
      makeRoute(6, 'GET', '/Env/:mode<prod|dev>', {
        staticSegments: ['Env', null],
        params: [{ name: 'mode', segmentIndex: 1, constraint: { kind: 'enum', raw: 'prod|dev', values: ['prod', 'dev'] } }],
      }),
      makeRoute(7, 'GET', '/Alpha/:code<alpha>', {
        staticSegments: ['Alpha', null],
        params: [{ name: 'code', segmentIndex: 1, constraint: { kind: 'alpha', raw: 'alpha' } }],
      }),
      makeRoute(8, 'GET', '/Alnum/:tag<alnum>', {
        staticSegments: ['Alnum', null],
        params: [{ name: 'tag', segmentIndex: 1, constraint: { kind: 'alnum', raw: 'alnum' } }],
      }),
      makeRoute(9, 'ALL' as HttpMethod, '/Files/*', { staticSegments: ['Files', null], isWildcard: true }),
      makeRoute(10, 'GET', '/StrictEnd/', { staticSegments: ['StrictEnd'] }),
    ];

    const segPool = fc.constantFrom(
      'Items',
      'items',
      'Exact',
      'exact',
      '42',
      'abc-1',
      'ABC_1',
      '550e8400-e29b-41d4-a716-446655440000',
      'not-a-uuid',
      'Env',
      'env',
      'prod',
      'staging',
      'Alpha',
      'Alnum',
      'OnlyAlpha',
      'Alpha99',
      'Files',
      'StrictEnd',
      'a%20b',
      'a%2Fb',
      '%ZZ',
      '..',
      '%2e%2e'
    );

    fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom<HttpMethod>('GET', 'HEAD', 'POST'),
        fc.array(segPool, { minLength: 1, maxLength: 3 }),
        fc.boolean(),
        fc.boolean(),
        (caseSensitive, strict, decode, method, rawSegs, addTrail, addQuery) => {
          const opts: StructuralMatcherOptions = { caseSensitive, strict, decode };
          const rawPath = '/' + rawSegs.join('/') + (addTrail ? '/' : '') + (addQuery ? '?v=1' : '');
          const matcher = createStructuralMatcher(routes, opts);
          const ctx = makeCtx(rawPath);
          const id = matcher.matchRouteId!(method, rawPath, ctx);
          const expected = oracleResolve(routes, opts, method, rawPath);

          if (expected === 'dot') {
            expect(id).toBe(-2);
            expect(matcher.match(method, rawPath)).toBeNull();
          } else if (expected === null) {
            expect(id).toBe(-1);
            expect(matcher.match(method, rawPath)).toBeNull();
          } else {
            expect(id).toBe(expected.id);
            expect(ctx.params).toEqual(expected.params);
            expect(matcher.match(method, rawPath)?.route.id).toBe(expected.id);
          }
        }
      ),
      { numRuns: 200, seed: 20261214 }
    );
  });

  it('enforces constrained mount routes and router caseSensitive option end-to-end inside createApp', async () => {
    const emptyRouter = {
      compileRoutes: (): CompiledRouteIR[] => [],
      compileMatcher: () => ({ hasUnsafeStaticKey: true, match: () => null, findAllowed: () => ({ allowed: [], allowHeader: '' }) }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    } as unknown as Router;

    const childRoute = makeRoute(2, 'GET', '/:orderId<int>', {
      mountPrefix: '/Orders',
      staticSegments: [null],
      params: [{ name: 'orderId', segmentIndex: 0, constraint: { kind: 'int', raw: 'int' } }],
    });
    const childRouter = {
      compileRoutes: (): CompiledRouteIR[] => [childRoute],
      compileMatcher: () => ({
        hasUnsafeStaticKey: false,
        match(method: HttpMethod, path: string) {
          if (method !== 'GET' || !/^\/\d+$/.test(path)) return null;
          return { route: childRoute, params: { orderId: path.slice(1) } };
        },
        findAllowed: () => ({ allowed: ['GET'], allowHeader: 'GET' }),
      }),
      routes: () => async (ctx: Context, next: () => Promise<void>) => {
        if (ctx.method === 'GET' && /^\/\d+$/.test(ctx.path)) {
          ctx.status = 200;
          ctx.body = { orderId: ctx.path.slice(1) };
          return;
        }
        await next();
      },
      [INSPECT_PROVIDER]: () => ({ data: { caseSensitive: true, strict: false, decode: true } }),
    } as unknown as Router;

    const app = createApp({ env: 'production', router: emptyRouter });
    app.route('/Orders', childRouter);
    app.use(async (ctx, next) => {
      await next();
      if (!ctx.responded && ctx.body === undefined) {
        ctx.status = 404;
        ctx.body = 'fell-through';
      }
    });
    await app.ready();
    const dispatch = app.compile().dispatch!;

    const okCtx = createMockContext({ method: 'GET', path: '/Orders/42', url: '/Orders/42', originalPath: '/Orders/42' });
    await dispatch(okCtx);
    expect(okCtx.status).toBe(200);

    const badConstraintCtx = createMockContext({
      method: 'GET',
      path: '/Orders/abc',
      url: '/Orders/abc',
      originalPath: '/Orders/abc',
    });
    await dispatch(badConstraintCtx);
    expect(badConstraintCtx.status).toBe(404);
    expect(badConstraintCtx.body).toBe('fell-through');

    const badCaseCtx = createMockContext({
      method: 'GET',
      path: '/orders/42',
      url: '/orders/42',
      originalPath: '/orders/42',
    });
    await dispatch(badCaseCtx);
    expect(badCaseCtx.status).toBe(404);
    expect(badCaseCtx.body).toBe('fell-through');
  });

  it('derives wildcard before strict trailing-slash check and fails closed on unknown constraints (SEC-002)', () => {
    const syntheticWildcard = makeRoute(2, 'GET', '/files/*', { staticSegments: [], isWildcard: false });
    const strictWildcardMatcher = createStructuralMatcher([syntheticWildcard], { strict: true });
    expect(strictWildcardMatcher.match('GET', '/files/a/b/')?.route.id).toBe(2);

    const unknownConstraintRoute = makeRoute(3, 'GET', '/items/:id<hex>', { staticSegments: [] });
    const unknownMatcher = createStructuralMatcher([unknownConstraintRoute]);
    expect(() => unknownMatcher.match('GET', '/items/abc')).toThrow();
  });
});
