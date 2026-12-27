import type { Context, RouteHandler } from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EMPTY_PARAMS } from '../constants';
import { DOD_FALLBACK } from '../dod-table';
import { probeDodDispatch } from '../match-route';
import { createRouter } from '../router';
import { createNode, type TrieNode } from '../segment-trie';
import { addRoute } from '../registration';
import { createRouterState, resolveRouterOptions } from '../state';
import { matchNodeIndexedPooled } from '../walk-pool';

const makeHandler = (label: string): RouteHandler => {
  const fn: RouteHandler = () => {};
  Object.defineProperty(fn, 'name', { value: label });
  return fn;
};

describe('DOD unambiguous prefix-wildcard fast path and walk-pool parity', () => {
  it('resolves an unambiguous prefix wildcard directly via probeDodDispatch without returning DOD_FALLBACK', () => {
    const root: TrieNode = createNode('');
    const opts = resolveRouterOptions({});
    const state = createRouterState(root, opts, new Map(), []);
    const assetsHandler = makeHandler('assetsWildcard');

    addRoute('GET', '/assets/*', [assetsHandler], [], state);
    addRoute('GET', '/users/:id<int>', [makeHandler('userInt')], [], state);

    const ctx = { params: EMPTY_PARAMS } as Context;
    const lookupPath = '/assets/css/app.min.css';
    const hit = probeDodDispatch(state, 'GET', lookupPath, lookupPath, -1, 0, ctx);

    expect(hit).toBeDefined();
    expect(hit).not.toBe(DOD_FALLBACK);
    expect(hit?.handler).toBe(assetsHandler);
    expect(ctx.params).toEqual({ '*': 'css/app.min.css' });
  });

  it('falls back to DOD_FALLBACK when a wildcard prefix has a competing route or root wildcard', () => {
    const root: TrieNode = createNode('');
    const opts = resolveRouterOptions({});
    const state = createRouterState(root, opts, new Map(), []);
    const assetsWc = makeHandler('assetsWc');
    const assetsSpecial = makeHandler('assetsSpecial');

    addRoute('GET', '/assets/*', [assetsWc], [], state);
    addRoute('GET', '/assets/:kind/meta', [assetsSpecial], [], state);

    const ctx = { params: EMPTY_PARAMS } as Context;
    const lookupPath = '/assets/css/app.min.css';
    const hit = probeDodDispatch(state, 'GET', lookupPath, lookupPath, 3, 0, ctx);

    expect(hit).toBe(DOD_FALLBACK);
  });

  it('keeps unambiguous prefix-wildcard fast path active even when a root /* wildcard is registered', () => {
    const root: TrieNode = createNode('');
    const opts = resolveRouterOptions({});
    const state = createRouterState(root, opts, new Map(), []);
    const rootWc = makeHandler('rootWc');
    const assetsWc = makeHandler('assetsWc');

    addRoute('GET', '/*', [rootWc], [], state);
    addRoute('GET', '/assets/*', [assetsWc], [], state);

    const ctx = { params: EMPTY_PARAMS } as Context;
    const lookupPath = '/assets/css/app.min.css';
    const hit = probeDodDispatch(state, 'GET', lookupPath, lookupPath, 3, 0, ctx);

    expect(hit).toBeDefined();
    expect(hit).not.toBe(DOD_FALLBACK);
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

  it('preserves exact match and param parity between compileMatcher and pure walk-pool across generated routes', async () => {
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

        if (directMatch === null) {
          expect(compiled).toBeNull();
        } else {
          expect(compiled).not.toBeNull();
          expect(compiled!.route.pattern).toBe(directMatch.routePattern);
          expect(compiled!.params).toEqual(directMatch.params);
        }

        const internalState = (router as unknown as { state: { root: TrieNode } }).state;
        const bindNames: string[] = [];
        const bindValues: string[] = [];
        const normalizedLookup = !req.strict && rawPath.length > 1 && rawPath.endsWith('/')
          ? rawPath.slice(0, -1)
          : rawPath;
        const folded = req.caseSensitive ? normalizedLookup : normalizedLookup.toLowerCase();
        const walkHit = matchNodeIndexedPooled(
          internalState.root,
          folded,
          1,
          bindNames,
          bindValues,
          req.method,
          true,
          !req.caseSensitive,
          undefined,
          -1,
          req.strict
        );

        if (walkHit === null) {
          expect(compiled).toBeNull();
        } else {
          expect(compiled).not.toBeNull();
          expect(compiled!.route.pattern).toBe(walkHit.routePattern);
          const expectedParams: Record<string, string> = {};
          for (let k = 0; k < bindNames.length; k++) {
            expectedParams[bindNames[k]!] = bindValues[k]!;
          }
          expect(compiled!.params).toEqual(expectedParams);
        }
      }),
      { numRuns: 120, seed: 20261217 }
    );
  });
});
