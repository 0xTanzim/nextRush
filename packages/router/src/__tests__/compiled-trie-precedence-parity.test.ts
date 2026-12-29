import type { Context, RouteHandler } from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  createNode,
  createRouterState,
  matchDynamicEntry,
  resolveRouterOptions,
  type TrieNode,
} from '../compiled-trie';
import { EMPTY_PARAMS } from '../constants';
import { addRoute } from '../registration';
import { createRouter } from '../router';

const makeHandler = (label: string): RouteHandler => {
  const fn: RouteHandler = () => {};
  Object.defineProperty(fn, 'name', { value: label });
  return fn;
};

describe('Compiled trie wildcard precedence and matcher parity', () => {
  it('resolves an unambiguous prefix wildcard directly via matchDynamicEntry', () => {
    const root: TrieNode = createNode('');
    const opts = resolveRouterOptions({});
    const state = createRouterState(root, opts, new Map(), []);
    const assetsHandler = makeHandler('assetsWildcard');

    addRoute('GET', '/assets/*', [assetsHandler], [], state);
    addRoute('GET', '/users/:id<int>', [makeHandler('userInt')], [], state);

    const ctx = { params: EMPTY_PARAMS } as Context;
    const lookupPath = '/assets/css/app.min.css';
    const hit = matchDynamicEntry(state, 'GET', lookupPath, lookupPath, -1, 0, ctx);

    expect(hit).not.toBeNull();
    expect(hit?.handler).toBe(assetsHandler);
    expect(ctx.params).toEqual({ '*': 'css/app.min.css' });
  });

  it('resolves competing param vs wildcard routes under the same prefix with exact precedence', () => {
    const root: TrieNode = createNode('');
    const opts = resolveRouterOptions({});
    const state = createRouterState(root, opts, new Map(), []);
    const assetsWc = makeHandler('assetsWc');
    const assetsSpecial = makeHandler('assetsSpecial');

    addRoute('GET', '/assets/*', [assetsWc], [], state);
    addRoute('GET', '/assets/:kind/meta', [assetsSpecial], [], state);

    const ctxWc = { params: EMPTY_PARAMS } as Context;
    const wcHit = matchDynamicEntry(state, 'GET', '/assets/css/app.min.css', '/assets/css/app.min.css', -1, 0, ctxWc);
    expect(wcHit?.handler).toBe(assetsWc);
    expect(ctxWc.params).toEqual({ '*': 'css/app.min.css' });

    const ctxSpecial = { params: EMPTY_PARAMS } as Context;
    const specialHit = matchDynamicEntry(state, 'GET', '/assets/css/meta', '/assets/css/meta', -1, 0, ctxSpecial);
    expect(specialHit?.handler).toBe(assetsSpecial);
    expect(ctxSpecial.params).toEqual({ kind: 'css' });
  });

  it('prefers /assets/* over root /* wildcard on matching prefix', () => {
    const root: TrieNode = createNode('');
    const opts = resolveRouterOptions({});
    const state = createRouterState(root, opts, new Map(), []);
    const rootWc = makeHandler('rootWc');
    const assetsWc = makeHandler('assetsWc');

    addRoute('GET', '/*', [rootWc], [], state);
    addRoute('GET', '/assets/*', [assetsWc], [], state);

    const ctx = { params: EMPTY_PARAMS } as Context;
    const lookupPath = '/assets/css/app.min.css';
    const hit = matchDynamicEntry(state, 'GET', lookupPath, lookupPath, -1, 0, ctx);

    expect(hit).not.toBeNull();
    expect(hit?.handler).toBe(assetsWc);
    expect(ctx.params).toEqual({ '*': 'css/app.min.css' });
  });

  it('rejects empty wildcard remainder in strict mode across compiled matcher, match(), and routes()', () => {
    const strictRouter = createRouter({ strict: true });
    strictRouter.route('GET', '/assets/*', makeHandler('assets'));
    const strictMatcher = strictRouter.compileMatcher();

    expect(strictRouter.match('GET', '/assets/')).toBeNull();
    expect(strictMatcher.match('GET', '/assets/')).toBeNull();
    expect(strictRouter.match('GET', '/assets/x')?.params).toEqual({ '*': 'x' });
    expect(strictMatcher.match('GET', '/assets/x')?.params).toEqual({ '*': 'x' });

    const nonStrictRouter = createRouter({ strict: false });
    nonStrictRouter.route('GET', '/assets/*', makeHandler('assets'));
    const nonStrictMatcher = nonStrictRouter.compileMatcher();

    expect(nonStrictRouter.match('GET', '/assets/')).toBeNull();
    expect(nonStrictMatcher.match('GET', '/assets/')).toBeNull();
  });

  it('preserves exact match, matchRouteId, and param parity across generated routes', async () => {
    const methods = ['GET', 'POST'] as const;
    const routeArb = fc.array(
      fc.record({
        method: fc.constantFrom(...methods),
        kind: fc.constantFrom('static', 'param', 'int', 'slug', 'wildcard'),
        prefix: fc.constantFrom('users', 'assets', 'orgs', 'v1'),
        tail: fc.constantFrom('info', 'detail', 'files'),
      }),
      { minLength: 2, maxLength: 10 }
    );

    const pathArb = fc.record({
      method: fc.constantFrom(...methods),
      prefix: fc.constantFrom('users', 'assets', 'orgs', 'v1', 'unknown'),
      seg2: fc.constantFrom('42', 'hello-world', 'css', 'info', 'AbC'),
      seg3: fc.option(fc.constantFrom('detail', 'files', 'app.min.css'), { nil: undefined }),
      trailingSlash: fc.boolean(),
      caseSensitive: fc.boolean(),
      strict: fc.boolean(),
    });

    await fc.assert(
      fc.property(routeArb, pathArb, (specs, req) => {
        const router = createRouter({
          caseSensitive: req.caseSensitive,
          strict: req.strict,
        });

        const seen = new Set<string>();
        for (let i = 0; i < specs.length; i++) {
          const s = specs[i]!;
          let pattern: string;
          if (s.kind === 'static') pattern = `/${s.prefix}/${s.tail}`;
          else if (s.kind === 'param') pattern = `/${s.prefix}/:id/${s.tail}`;
          else if (s.kind === 'int') pattern = `/${s.prefix}/:id<int>`;
          else if (s.kind === 'slug') pattern = `/${s.prefix}/:slug<slug>`;
          else pattern = `/${s.prefix}/*`;

          const key = `${s.method}:${pattern}`;
          if (seen.has(key)) continue;
          seen.add(key);
          try {
            router.route(s.method, pattern, makeHandler(`h${i}`));
          } catch {
            // Skip conflicting param names on same depth if generated
          }
        }

        const matcher = router.compileMatcher();
        const basePath = req.seg3 ? `/${req.prefix}/${req.seg2}/${req.seg3}` : `/${req.prefix}/${req.seg2}`;
        const rawPath = req.trailingSlash ? `${basePath}/` : basePath;
        const compiled = matcher.match(req.method, rawPath);
        const directMatch = router.match(req.method, rawPath);
        const slotCtx = { path: rawPath, originalPath: rawPath, params: EMPTY_PARAMS } as Context;
        const routeId = matcher.matchRouteId!(req.method, rawPath, slotCtx, false);

        if (directMatch === null) {
          expect(compiled).toBeNull();
          expect(routeId).toBe(-1);
        } else {
          expect(compiled).not.toBeNull();
          expect(compiled!.route.pattern).toBe(directMatch.routePattern);
          expect(compiled!.params).toEqual(directMatch.params);
          expect(routeId).toBe(directMatch.routeId);
          expect(slotCtx.params).toEqual(directMatch.params);
        }
      }),
      { numRuns: 120, seed: 20261217 }
    );
  });

  it('agrees with an independent brute-force precedence oracle across seeded route tables and queries', async () => {
    const staticToks = ['a', 'b', 'c', 'logo.png'];
    const valToks = ['a', 'b', 'c', '123', 'abc', 'abc123', 'a-b', 'A', 'logo.png', 'caf%C3%A9'];
    const constraints: ReadonlyArray<readonly [string, (v: string) => boolean]> = [
      ['int', (v) => v.length > 0 && v.length <= 20 && /^[0-9]+$/.test(v)],
      ['alpha', (v) => /^[A-Za-z]+$/.test(v)],
      ['alnum', (v) => /^[A-Za-z0-9]+$/.test(v)],
    ];

    type OracleSeg =
      | { kind: 0; val: string }
      | { kind: 1; name: string; pred: (v: string) => boolean }
      | { kind: 2; name: string };
    interface OracleRoute {
      method: 'GET' | 'POST';
      pattern: string;
      segs: OracleSeg[];
      isWildcard: boolean;
      trail: boolean;
    }
    interface OracleCandidate {
      pattern: string;
      ranks: number[];
      idx: number;
      params: Record<string, string>;
      isWildcard: boolean;
    }

    function oracleMatch(
      routes: readonly OracleRoute[],
      method: string,
      rawPath: string,
      cs: boolean,
      strict: boolean,
      decode: boolean
    ): OracleCandidate | null {
      let p = rawPath;
      const trail = strict && p.length > 1 && p.endsWith('/');
      if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
      const norm = cs ? p : p.toLowerCase();
      const rawSegs = p === '/' ? [] : p.slice(1).split('/');
      const lookupSegs = norm === '/' ? [] : norm.slice(1).split('/');
      const candidates: OracleCandidate[] = [];
      for (let idx = 0; idx < routes.length; idx++) {
        const r = routes[idx]!;
        if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
        if (strict && !r.isWildcard && trail !== r.trail) continue;
        const params: Record<string, string> = {};
        const ranks: number[] = [];
        let ok = true;
        if (r.isWildcard) {
          if (lookupSegs.length <= r.segs.length) {
            ok = false;
          } else {
            for (let i = 0; i < r.segs.length; i++) {
              const rs = r.segs[i]!;
              if (rs.kind === 0) {
                if ((cs ? rs.val : rs.val.toLowerCase()) !== lookupSegs[i]) {
                  ok = false;
                  break;
                }
                ranks.push(0);
              } else if (rs.kind === 1) {
                const raw = rawSegs[i]!;
                const v = decode && raw.includes('%') ? decodeURIComponent(raw) : raw;
                if (!rs.pred(v)) {
                  ok = false;
                  break;
                }
                params[rs.name] = v;
                ranks.push(1);
              } else {
                const raw = rawSegs[i]!;
                params[rs.name] = decode && raw.includes('%') ? decodeURIComponent(raw) : raw;
                ranks.push(2);
              }
            }
            if (ok) {
              const wcSrc = strict && trail ? rawPath.slice(1).split('/') : rawSegs;
              const rem = wcSrc.slice(r.segs.length).join('/');
              if (rem.length === 0) ok = false;
              else {
                params['*'] = decode && rem.includes('%') ? decodeURIComponent(rem) : rem;
                ranks.push(3);
              }
            }
          }
        } else {
          if (lookupSegs.length !== r.segs.length) ok = false;
          else {
            for (let i = 0; i < r.segs.length; i++) {
              const rs = r.segs[i]!;
              if (rs.kind === 0) {
                if ((cs ? rs.val : rs.val.toLowerCase()) !== lookupSegs[i]) {
                  ok = false;
                  break;
                }
                ranks.push(0);
              } else if (rs.kind === 1) {
                const raw = rawSegs[i]!;
                const v = decode && raw.includes('%') ? decodeURIComponent(raw) : raw;
                if (!rs.pred(v)) {
                  ok = false;
                  break;
                }
                params[rs.name] = v;
                ranks.push(1);
              } else {
                const raw = rawSegs[i]!;
                params[rs.name] = decode && raw.includes('%') ? decodeURIComponent(raw) : raw;
                ranks.push(2);
              }
            }
          }
        }
        if (ok) candidates.push({ pattern: r.pattern, ranks, idx, params, isWildcard: r.isWildcard });
      }
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => {
        const len = Math.min(a.ranks.length, b.ranks.length);
        for (let i = 0; i < len; i++) {
          if (a.ranks[i] !== b.ranks[i]) return a.ranks[i]! - b.ranks[i]!;
        }
        if (a.ranks.length !== b.ranks.length) {
          if (a.isWildcard && !b.isWildcard) return 1;
          if (b.isWildcard && !a.isWildcard) return -1;
        }
        return a.idx - b.idx;
      });
      return candidates[0]!;
    }

    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 0x7fffffff }), (seed0) => {
        let seed = seed0 >>> 0;
        const rand = (): number => {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          return seed / 0x100000000;
        };
        const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;
        const cs = rand() < 0.3;
        const strict = rand() < 0.3;
        const decode = rand() < 0.7;
        const router = createRouter({ caseSensitive: cs, strict, decode });
        const added: OracleRoute[] = [];
        const seenPat = new Set<string>();
        const nRoutes = 4 + Math.floor(rand() * 10);
        for (let i = 0; i < nRoutes; i++) {
          const method = rand() < 0.75 ? 'GET' : 'POST';
          const depth = 1 + Math.floor(rand() * 4);
          const segs: OracleSeg[] = [];
          const patParts: string[] = [];
          let isWildcard = false;
          for (let d = 0; d < depth; d++) {
            const k = rand();
            if (d === depth - 1 && k < 0.18) {
              isWildcard = true;
              patParts.push('*');
              break;
            } else if (k < 0.5) {
              const tok = pick(staticToks);
              segs.push({ kind: 0, val: tok });
              patParts.push(tok);
            } else if (k < 0.78) {
              const c = pick(constraints);
              const name = `p${d}`;
              segs.push({ kind: 1, name, pred: c[1] });
              patParts.push(`:${name}<${c[0]}>`);
            } else {
              const name = `p${d}`;
              segs.push({ kind: 2, name });
              patParts.push(`:${name}`);
            }
          }
          const trail = !isWildcard && strict && rand() < 0.25;
          const pattern = '/' + patParts.join('/') + (trail ? '/' : '');
          const key = method + '\0' + (cs ? pattern : pattern.toLowerCase());
          if (seenPat.has(key)) continue;
          seenPat.add(key);
          try {
            router.route(method, pattern, makeHandler(pattern));
          } catch {
            continue;
          }
          added.push({ method, pattern, segs, isWildcard, trail });
        }
        const matcher = router.compileMatcher();
        for (let q = 0; q < 10; q++) {
          const method = pick(['GET', 'POST', 'HEAD'] as const);
          const depth = 1 + Math.floor(rand() * 4);
          const rawPath =
            '/' + Array.from({ length: depth }, () => pick(valToks)).join('/') + (rand() < 0.2 ? '/' : '');
          const compiled = matcher.match(method, rawPath);
          const oracle = oracleMatch(added, method, rawPath, cs, strict, decode);
          expect(compiled?.route.pattern ?? null).toBe(oracle?.pattern ?? null);
          expect(compiled?.params ?? {}).toEqual(oracle?.params ?? {});
        }
      }),
      { numRuns: 100, seed: 20261228 }
    );
  });
});
