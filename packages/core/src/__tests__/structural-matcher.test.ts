import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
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

async function makeMountedOrdersApp(childRouter: Router) {
  const emptyRouter = {
    compileRoutes: (): CompiledRouteIR[] => [],
    compileMatcher: () => ({ hasUnsafeStaticKey: true, match: () => null, findAllowed: () => ({ allowed: [], allowHeader: '' }) }),
    routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
  } as unknown as Router;
  const app = createApp({ env: 'production', router: emptyRouter });
  app.route('/Orders', childRouter);
  app.use(async (ctx, next) => {
    await next();
    if (!ctx.responded && ctx.body === undefined) { ctx.status = 404; ctx.body = 'fell-through'; }
  });
  await app.ready();
  return app;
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
    expect(allowed.allowed).toEqual(['GET', 'HEAD', 'POST']);
    expect(allowed.allowHeader).toBe('GET, HEAD, POST');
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
    expect(strictCaseMatcher.match('GET', '/strict/')?.route.id).toBe(3);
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

    const app = await makeMountedOrdersApp(childRouter);
    const dispatch = app.compile().dispatch!;
    const run = async (path: string): Promise<Context> => {
      const ctx = createMockContext({ method: 'GET', path, url: path, originalPath: path });
      await dispatch(ctx);
      return ctx;
    };

    expect((await run('/Orders/42')).status).toBe(200);
    const badConstraintCtx = await run('/Orders/abc');
    expect(badConstraintCtx.status).toBe(404);
    expect(badConstraintCtx.body).toBe('fell-through');
    const badCaseCtx = await run('/orders/42');
    expect(badCaseCtx.status).toBe(404);
    expect(badCaseCtx.body).toBe('fell-through');
  });

  it('derives wildcard before strict trailing-slash check and fails closed on unknown constraints (SEC-002)', () => {
    const syntheticWildcard = makeRoute(2, 'GET', '/files/*', { staticSegments: [], isWildcard: false });
    const strictWildcardMatcher = createStructuralMatcher([syntheticWildcard], { strict: true });
    expect(strictWildcardMatcher.match('GET', '/files/a/b/')?.route.id).toBe(2);

    const unknownConstraintRoute = makeRoute(3, 'GET', '/items/:id<hex>', { staticSegments: [] });
    const unknownMatcher = createStructuralMatcher([unknownConstraintRoute]);
    let thrownCode: unknown;
    try {
      unknownMatcher.match('GET', '/items/abc');
    } catch (err) {
      thrownCode = (err as { code?: unknown }).code;
    }
    expect(thrownCode).toBe('NR_RTR_INVALID_CONSTRAINT');
  });

  it('findAllowed inserts HEAD after GET once, preserving order', () => {
    const r = (id: number, method: HttpMethod, seg: string) =>
      makeRoute(id, method, `/${seg}/:id`, { staticSegments: [seg, null], params: [{ name: 'id', segmentIndex: 1 }] });
    const cases: [CompiledRouteIR[], string, string[]][] = [
      [[r(2, 'GET', 'u'), r(3, 'POST', 'u')], '/u/42', ['GET', 'HEAD', 'POST']],
      [[r(2, 'GET', 'u'), r(4, 'HEAD', 'u'), r(3, 'POST', 'u')], '/u/42', ['GET', 'HEAD', 'POST']],
      [[r(4, 'HEAD', 'u'), r(2, 'GET', 'u')], '/u/1', ['HEAD', 'GET']],
      [[r(2, 'GET', 'u')], '/u/1', ['GET', 'HEAD']],
      [[r(3, 'POST', 'u'), r(2, 'GET', 'u'), r(5, 'DELETE', 'u')], '/u/9', ['POST', 'GET', 'HEAD', 'DELETE']],
      [[r(2, 'HEAD', 'u')], '/u/1', ['HEAD']],
      [[r(2, 'ALL' as HttpMethod, 'u')], '/u/1', ['ALL']],
    ];
    for (const [routes, path, expected] of cases) {
      const res = createStructuralMatcher(routes).findAllowed(path);
      expect(res.allowed).toEqual(expected);
      expect(res.allowHeader).toBe(expected.join(', '));
    }
    expect(createStructuralMatcher(cases[0]![0]).findAllowed('/u/../42')).toEqual({ allowed: [], allowHeader: '' });
  });

  it('rejects hostile encoded segments in alias positions with exact codes', () => {
    const cases: [string, string, number][] = [
      ['café', '/caf%C3%A9', 2],
      ['a/b', '/a%2Fb', -1],
      ['a\\b', '/a\\b', -2],
      ['a\\b', '/a%5Cb', -2],
      ['..', '/%2e%2e', -2],
      ['.', '/%2E', -2],
      ['..', '/%252e%252e', -1],
      ['café', '/caf%c0%ae', -2],
      ['café', '/caf%c1%9c', -2],
      ['café', '/caf%00%e9', -2],
      ['café', '/caf%ZZ%A9', -1],
      ['a/b', '/a%20b', -1],
    ];
    for (const [lit, path, code] of cases) {
      const m = createStructuralMatcher([makeRoute(2, 'GET', '/' + lit, { staticSegments: [lit] })]);
      expect(m.matchRouteId!('GET', path, makeCtx(path))).toBe(code);
    }
  });

  it('static alias equivalence matches independent spec oracle across generated encodings (seeded fast-check)', () => {
    const sd = (raw: string): string | undefined => {
      if (!raw.includes('%')) return undefined;
      try { const d = decodeURIComponent(raw); return d === raw || d === '.' || d === '..' || d.includes('/') || d.includes('\\') ? undefined : d; }
      catch { return undefined; }
    };
    const specEq = (lit: string, seg: string, cs: boolean): boolean => {
      const eq = (a: string, b: string): boolean => (cs ? a === b : a.toLowerCase() === b.toLowerCase());
      if (eq(seg, lit)) return true;
      let nonAscii = false;
      for (let i = 0; i < lit.length; i++) {
        if (lit.charCodeAt(i) > 0x7f) {
          nonAscii = true;
          break;
        }
      }
      if (nonAscii) {
        let enc: string;
        try {
          enc = encodeURI(lit);
        } catch {
          return false;
        }
        return eq(seg, enc) || (cs && seg === enc.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()));
      }
      const dLit = sd(lit);
      return dLit !== undefined && eq(seg, dLit);
    };
    const form = (v: string, f: number): string => {
      const e = encodeURIComponent(v);
      return f === 0 ? v : f === 3 ? encodeURIComponent(e) : f === 1 ? e : e.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    };
    const cased = (v: string, mode: number): string => (mode === 0 ? v : mode === 1 ? v.toLowerCase() : v.toUpperCase());
    fc.assert(
      fc.property(
        fc.constantFrom('café', 'Café', 'naïve', '日本', 'a b', 'Æther', 'résumé', 'a/b', 'a\\b', '..', '.'),
        fc.constantFrom(0, 1, 2, 3),
        fc.constantFrom(0, 1, 2, 3),
        fc.constantFrom(0, 1, 2),
        fc.boolean(),
        fc.boolean(),
        (base, litForm, segForm, segCase, caseSensitive, decode) => {
          const lit = form(base, litForm);
          const seg = form(cased(base, segCase), segForm);
          const expected = !seg.includes('/') && !hasUnsafeDotSeg('/' + seg) && specEq(lit, seg, caseSensitive);
          const hit = createStructuralMatcher([makeRoute(2, 'GET', '/' + lit, { staticSegments: [lit] })], {
            caseSensitive,
            decode,
          }).match('GET', '/' + seg);
          expect(hit === null).toBe(!expected);
          if (expected) expect(hit?.route.id).toBe(2);
        }
      ),
      { numRuns: 300, seed: 20261215 }
    );
  });

  it('mounted child constraint route serves HEAD via GET and exact 405 Allow through app.fetch', async () => {
    const childHandler = ((ctx: Context) => {
      ctx.json({ orderId: ctx.params.orderId });
    }) as unknown as Middleware;
    const childRoute = makeRoute(2, 'GET', '/:orderId<int>', {
      mountPrefix: '/Orders', staticSegments: [null],
      params: [{ name: 'orderId', segmentIndex: 0, constraint: { kind: 'int', raw: 'int' } }],
      handler: childHandler as unknown as CompiledRouteIR['handler'], stages: [{ kind: StageKind.HANDLER, name: 'h', fn: childHandler }],
    });
    const childMatcher = createStructuralMatcher([childRoute]);
    const childRouter = {
      compileRoutes: (): CompiledRouteIR[] => [childRoute],
      compileMatcher: () => childMatcher,
      routes: () => async (ctx: Context, next: () => Promise<void>) => {
        const hit = childMatcher.match(ctx.method, ctx.path);
        if (hit !== null) { ctx.status = 200; ctx.json({ orderId: hit.params.orderId }); return; }
        const allowed = childMatcher.findAllowed(ctx.path);
        if (allowed.allowed.length > 0) { ctx.status = 405; ctx.set('Allow', allowed.allowHeader); ctx.body = 'Method Not Allowed'; return; }
        await next();
      },
      [INSPECT_PROVIDER]: () => ({ data: { caseSensitive: true, strict: false, decode: true } }),
    } as unknown as Router;
    const app = await makeMountedOrdersApp(childRouter);
    const getRes = await app.fetch(new Request('http://localhost/Orders/42'));
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({ orderId: '42' });
    expect((await app.fetch(new Request('http://localhost/Orders/42', { method: 'HEAD' }))).status).toBe(200);
    const postRes = await app.fetch(new Request('http://localhost/Orders/42', { method: 'POST' }));
    expect(postRes.status).toBe(405);
    expect(postRes.headers.get('allow')).toBe('GET, HEAD');
    const badRes = await app.fetch(new Request('http://localhost/Orders/abc'));
    expect(badRes.status).toBe(404);
    expect(badRes.headers.get('allow')).toBeNull();
    expect(await badRes.text()).toBe('{"error":"Not Found"}');
  });

  it('static percent-alias is decode-independent like router registration while param decode:false stays raw', () => {
    const routes: CompiledRouteIR[] = [
      makeRoute(2, 'GET', '/café/:name', {
        staticSegments: ['café', null],
        params: [{ name: 'name', segmentIndex: 1 }],
      }),
    ];
    const matcher = createStructuralMatcher(routes, { decode: false });
    expect(matcher.match('GET', '/caf%C3%A9/Alice%20Smith')?.route.id).toBe(2);
    expect(matcher.match('GET', '/caf%C3%A9/Alice%20Smith')?.params).toEqual({ name: 'Alice%20Smith' });
  });

  it('static alias parity with router semantics and bounded match-time decoding', () => {
    const routes: CompiledRouteIR[] = [];
    for (let i = 0; i < 50; i++) {
      routes.push(
        makeRoute(i + 2, 'GET', `/s${i}/x`, { staticSegments: [`s${i}`, 'x'], params: [] })
      );
    }
    routes.push(
      makeRoute(99, 'GET', '/café/x', { staticSegments: ['café', 'x'], params: [] }),
      makeRoute(100, 'GET', '/admin', { staticSegments: ['admin'], params: [] }),
      makeRoute(101, 'GET', '/%61rtist', { staticSegments: ['%61rtist'], params: [] })
    );
    const matcher = createStructuralMatcher(routes);
    const decodeSpy = vi.spyOn(globalThis, 'decodeURIComponent');
    try {
      const missDeltas: number[] = [];
      for (const path of ['/%41%42%43/x', '/%61dmin', '/%2561rtist']) {
        decodeSpy.mockClear();
        expect(matcher.match('GET', path)).toBeNull();
        missDeltas.push(decodeSpy.mock.calls.length);
      }
      decodeSpy.mockClear();
      expect(matcher.match('GET', '/caf%C3%A9/x')?.route.id).toBe(99);
      expect(matcher.match('GET', '/admin')?.route.id).toBe(100);
      expect(matcher.match('GET', '/%61rtist')?.route.id).toBe(101);
      const hitCalls = decodeSpy.mock.calls.length;
      expect(Math.max(...missDeltas)).toBeLessThanOrEqual(2);
      expect(hitCalls).toBeLessThanOrEqual(2);
    } finally {
      decodeSpy.mockRestore();
    }
  });

  it('findAllowed emits acceptQuery on QUERY routes with HEAD synthesized after GET and fails closed on constraints and dot segments', () => {
    const querySearchRoute = makeRoute(2, 'GET', '/search', { staticSegments: ['search'] });
    const queryRouteDirect = makeRoute(3, 'QUERY', '/search', {
      staticSegments: ['search'],
      acceptQuery: ['application/json', 'application/graphql'],
    });
    const orderRoute = makeRoute(4, 'POST', '/orders/:id<int>', {
      staticSegments: ['orders', null],
      params: [{ name: 'id', segmentIndex: 1, constraint: { kind: 'int', raw: 'int' } }],
    });
    const matcher = createStructuralMatcher([querySearchRoute, queryRouteDirect, orderRoute]);

    expect(matcher.findAllowed('/search')).toEqual({
      allowed: ['GET', 'HEAD', 'QUERY'],
      allowHeader: 'GET, HEAD, QUERY',
      acceptQuery: ['application/json', 'application/graphql'],
    });
    expect(matcher.findAllowed('/orders/42')).toEqual({
      allowed: ['POST'],
      allowHeader: 'POST',
    });
    expect(matcher.findAllowed('/orders/not-an-int')).toEqual({
      allowed: [],
      allowHeader: '',
    });
    expect(matcher.findAllowed('/search/../admin')).toEqual({
      allowed: [],
      allowHeader: '',
    });

    const metaQueryRoute = makeRoute(5, 'QUERY', '/reports', {
      staticSegments: ['reports'],
      metadata: { acceptQuery: ['application/sql'] },
    });
    const rootQueryRoute = makeRoute(6, 'QUERY', '/', {
      staticSegments: [],
      acceptQuery: ['application/json'],
    });
    const paramQueryRoute = makeRoute(7, 'QUERY', '/items/:id', {
      staticSegments: ['items', null],
      params: [{ name: 'id', segmentIndex: 1 }],
      acceptQuery: ['text/plain'],
    });
    const exactQueryRoute = makeRoute(8, 'QUERY', '/items/special', {
      staticSegments: ['items', 'special'],
      acceptQuery: ['application/vnd.special+json'],
    });
    const metaMatcher = createStructuralMatcher([metaQueryRoute, rootQueryRoute, paramQueryRoute, exactQueryRoute]);
    expect(metaMatcher.findAllowed('/reports')).toEqual({
      allowed: ['QUERY'],
      allowHeader: 'QUERY',
      acceptQuery: ['application/sql'],
    });
    expect(metaMatcher.findAllowed('/')).toEqual({
      allowed: ['QUERY'],
      allowHeader: 'QUERY',
      acceptQuery: ['application/json'],
    });
    expect(metaMatcher.findAllowed('/items/special')).toEqual({
      allowed: ['QUERY'],
      allowHeader: 'QUERY',
      acceptQuery: ['application/vnd.special+json'],
    });

    const constrainedFirstRoute = makeRoute(9, 'QUERY', '/:x<int>/b', {
      staticSegments: [null, 'b'],
      params: [{ name: 'x', segmentIndex: 0, constraint: { kind: 'int', raw: 'int' } }],
      acceptQuery: ['application/x-int'],
    });
    const literalFirstRoute = makeRoute(10, 'QUERY', '/42/:y', {
      staticSegments: ['42', null],
      params: [{ name: 'y', segmentIndex: 1 }],
      acceptQuery: ['application/literal-42'],
    });
    const precedenceMatcher = createStructuralMatcher([constrainedFirstRoute, literalFirstRoute]);
    expect(precedenceMatcher.match('QUERY', '/42/b')?.route.id).toBe(10);
    expect(precedenceMatcher.findAllowed('/42/b')).toEqual({
      allowed: ['QUERY'],
      allowHeader: 'QUERY',
      acceptQuery: ['application/literal-42'],
    });
  });
});
