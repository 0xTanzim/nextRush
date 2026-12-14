import {
  DYNAMIC_OVERFLOW_ROUTE_ID,
  UNMATCHED_ROUTE_ID,
  type CompiledMatcher,
  type CompiledRouteIR,
  type Context,
  type HttpMethod,
  type RouteHandler,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createCompiledMatcher } from '../compiled-matcher';
import { EMPTY_PARAMS } from '../constants';
import type { MatchState } from '../match-route';
import { createRouter } from '../router';
import {
  createNode,
  NodeType,
  type HandlerEntry,
  type StaticRouteMap,
} from '../segment-trie';
import { ReferenceRouterOracle } from './reference-oracle';

const noop: RouteHandler = () => {};
const METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'DELETE'];
const STATIC_WORDS = ['users', 'posts', 'items', 'api', 'v1', 'admin', 'files', 'meta'];
const CONSTRAINTS = ['int', 'uuid', 'slug', 'alpha', 'alnum', 'prod|staging|dev'] as const;
const SAMPLE_UUID = '550e8400-e29b-41d4-a716-446655440000';
const PROBE_SEGS = [
  ...STATIC_WORDS,
  'sub',
  'nested',
  'Users',
  'API',
  '42',
  '0',
  SAMPLE_UUID,
  'hello-world',
  'OnlyAlpha',
  'abc123',
  'prod',
  'staging',
  'weird_value',
  'hello%20world',
  'foo%2Fbar',
  '..',
  '%2e%2e',
];

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)]!;
}

function makeCtx(path: string, method: HttpMethod): Context {
  return {
    method,
    path,
    originalPath: path,
    params: {},
    query: {},
    headers: {},
    status: 200,
    body: undefined,
    state: {},
  } as unknown as Context;
}

function addRandomRoutes(
  router: ReturnType<typeof createRouter>,
  oracle: ReferenceRouterOracle,
  rng: () => number,
  prefix: string,
  count: number
): void {
  for (let i = 0; i < count; i++) {
    const method = pick(rng, METHODS);
    const segLen = 1 + Math.floor(rng() * 3);
    const parts: string[] = [];
    for (let sIdx = 0; sIdx < segLen; sIdx++) {
      const roll = rng();
      if (roll < 0.55) {
        parts.push(pick(rng, STATIC_WORDS));
      } else if (roll < 0.78) {
        parts.push(`:p${sIdx}<${pick(rng, CONSTRAINTS)}>`);
      } else {
        parts.push(`:u${sIdx}`);
      }
    }
    if (rng() < 0.12) parts.push('*');
    const localPattern = '/' + parts.join('/');
    const fullPattern = prefix === '' ? localPattern : `${prefix}${localPattern}`;
    try {
      router.route(method, localPattern, noop);
      oracle.add(method, fullPattern);
    } catch {
      void 0;
    }
  }
}

describe('CompiledMatcher.matchRouteId differential fuzzing', () => {
  const isNightly = process.env['NIGHTLY_FUZZ'] === '1';
  const numTables = isNightly ? 2000 : 200;
  const probesPerTable = 50;

  it(`matches ReferenceRouterOracle & compiled match() across ${numTables * probesPerTable} checks`, () => {
    const rng = createRng(20261214);

    for (let t = 0; t < numTables; t++) {
      const caseSensitive = rng() < 0.5;
      const strict = rng() < 0.25;
      const router = createRouter({ caseSensitive, strict, decode: true });
      const oracle = new ReferenceRouterOracle({ caseSensitive, strict, decode: true });

      const mainCount = 1 + Math.floor(rng() * 10);
      addRandomRoutes(router, oracle, rng, '', mainCount);

      if (rng() < 0.4) {
        const sub = createRouter({ caseSensitive, strict, decode: true });
        addRandomRoutes(sub, oracle, rng, '/sub', 1 + Math.floor(rng() * 4));
        if (rng() < 0.5) {
          const leaf = createRouter({ caseSensitive, strict, decode: true });
          addRandomRoutes(leaf, oracle, rng, '/sub/nested', 1 + Math.floor(rng() * 3));
          sub.mount('/nested', leaf);
        }
        router.mount('/sub', sub);
      }

      router.seal();
      const matcher = router.compileMatcher();
      expect(typeof matcher.matchRouteId).toBe('function');
      expect(typeof matcher.forEachStaticKey).toBe('function');

      const routeIdToIr = new Map<number, CompiledRouteIR>();

      for (let p = 0; p < probesPerTable; p++) {
        const method = rng() < 0.15 ? 'HEAD' : pick(rng, METHODS);
        const pLen = 1 + Math.floor(rng() * 4);
        const segs: string[] = [];
        for (let i = 0; i < pLen; i++) segs.push(pick(rng, PROBE_SEGS));
        let path = '/' + segs.join('/');
        if (rng() < 0.12) path = '//' + segs.join('//') + '/';
        else if (rng() < 0.15) path = path + '/';

        const oracleMatch = oracle.match(method, path);
        const compiledMatch = matcher.match(method, path);
        const legacyMatch = router.match(method, path);

        const ctx = makeCtx(path, method);
        const routeId = matcher.matchRouteId!(method, path, ctx);

        expect(compiledMatch !== null, `table=${t} ${method} ${path}`).toBe(
          oracleMatch !== null && !oracleMatch.rejected
        );

        if (compiledMatch === null && oracleMatch === null && legacyMatch === null) {
          expect(routeId, `table=${t} ${method} ${path}`).toBeLessThan(0);
          continue;
        }

        if (compiledMatch !== null) {
          if (oracleMatch !== null && !oracleMatch.rejected) {
            expect(compiledMatch.route.pattern, `table=${t} ${method} ${path}`).toBe(
              oracleMatch.pattern
            );
            const normalizedParams =
              compiledMatch.route.isWildcard &&
              path.endsWith('/') &&
              typeof compiledMatch.params['*'] === 'string' &&
              compiledMatch.params['*'].endsWith('/')
                ? { ...compiledMatch.params, '*': compiledMatch.params['*'].slice(0, -1) }
                : compiledMatch.params;
            expect(normalizedParams, `table=${t} ${method} ${path}`).toEqual(oracleMatch.params);
          }
          expect(routeId, `table=${t} ${method} ${path}`).toBeGreaterThanOrEqual(2);
          expect(routeId, `table=${t} ${method} ${path}`).toBe(compiledMatch.route.id);
          expect(ctx.params, `table=${t} ${method} ${path}`).toEqual(compiledMatch.params);
          expect(ctx.originalPath, `table=${t} ${method} ${path}`).toBe(path);
          if (legacyMatch !== null) {
            expect(routeId).toBe(legacyMatch.routeId);
          }
          const seenIr = routeIdToIr.get(routeId);
          if (seenIr !== undefined) {
            expect(seenIr.pattern).toBe(compiledMatch.route.pattern);
          } else {
            routeIdToIr.set(routeId, compiledMatch.route);
          }
        }
      }
    }
  });
});

describe('CompiledMatcher.matchRouteId edge contracts and sentinel handling', () => {
  it('never reassigns ctx.path on cls === 1 and binds original client casing on cls === 2', () => {
    const router = createRouter({ caseSensitive: false });
    router.get('/users/:id/posts/:postId', noop);
    router.seal();
    const matcher = router.compileMatcher();

    let pathSetCount = 0;
    let storedPath = '/users/alpha/posts/beta';
    const trackedCtx = {
      method: 'GET' as HttpMethod,
      get path() {
        return storedPath;
      },
      set path(v: string) {
        pathSetCount++;
        storedPath = v;
      },
      originalPath: storedPath,
      params: {},
    } as unknown as Context;

    const cleanId = matcher.matchRouteId!('GET', '/users/alpha/posts/beta', trackedCtx);
    expect(cleanId).toBeGreaterThanOrEqual(2);
    expect(pathSetCount).toBe(0);
    expect(trackedCtx.params).toEqual({ id: 'alpha', postId: 'beta' });

    const foldedCtx = makeCtx('/Users/ClientValue/Posts/AbC', 'GET');
    const foldedId = matcher.matchRouteId!('GET', '/Users/ClientValue/Posts/AbC', foldedCtx);
    expect(foldedId).toBe(cleanId);
    expect(foldedCtx.path).toBe('/users/clientvalue/posts/abc');
    expect(foldedCtx.originalPath).toBe('/Users/ClientValue/Posts/AbC');
    expect(foldedCtx.params).toEqual({ id: 'ClientValue', postId: 'AbC' });
  });

  it('rejects dot segments with -2 without pre-decoding and preserves %2F without resegmentation', () => {
    const router = createRouter({ decode: true });
    router.get('/files/:name', noop);
    router.get('/files/:name/:sub', noop);
    router.seal();
    const matcher = router.compileMatcher();

    for (const dotPath of ['/files/../secret', '/files/./a', '/files/%2e%2e/secret', '/files/%2E/x']) {
      const ctx = makeCtx(dotPath, 'GET');
      expect(matcher.matchRouteId!('GET', dotPath, ctx), dotPath).toBe(-2);
      expect(ctx.originalPath).toBe(dotPath);
    }

    const slashCtx = makeCtx('/files/folder%2Ffile.txt', 'GET');
    const matchedId = matcher.matchRouteId!('GET', '/files/folder%2Ffile.txt', slashCtx);
    expect(matchedId).toBeGreaterThanOrEqual(2);
    expect(slashCtx.params).toEqual({ name: 'folder/file.txt' });
  });

  it('supports autoHead, nested mounts, collectUriAliases static keys, and hasUnsafeStaticKey', () => {
    const api = createRouter();
    api.get('/health', noop);
    api.get('/hello%20world', noop);
    api.get('/items/:id<int>', noop);

    const root = createRouter();
    root.mount('/api', api);
    root.seal();

    const matcher = root.compileMatcher();
    expect(matcher.hasUnsafeStaticKey).toBe(true);

    const staticSeen: Array<{ method: HttpMethod; key: string; routeId: number }> = [];
    matcher.forEachStaticKey!((method, key, routeId) => {
      staticSeen.push({ method, key, routeId });
    });

    expect(staticSeen.some((s) => s.method === 'GET' && s.key === '/api/health')).toBe(true);
    expect(staticSeen.some((s) => s.method === 'HEAD' && s.key === '/api/health')).toBe(true);
    expect(staticSeen.some((s) => s.method === 'GET' && s.key === '/api/hello%20world')).toBe(true);
    expect(staticSeen.some((s) => s.method === 'GET' && s.key === '/api/hello world')).toBe(true);

    const headStaticCtx = makeCtx('/api/health', 'HEAD');
    expect(matcher.matchRouteId!('HEAD', '/api/health', headStaticCtx)).toBeGreaterThanOrEqual(2);

    const headParamCtx = makeCtx('/api/items/42', 'HEAD');
    expect(matcher.matchRouteId!('HEAD', '/api/items/42', headParamCtx)).toBeGreaterThanOrEqual(2);
    expect(headParamCtx.params).toEqual({ id: '42' });

    const aliasCtx = makeCtx('/api/hello%20world', 'GET');
    expect(matcher.matchRouteId!('GET', '/api/hello%20world', aliasCtx)).toBeGreaterThanOrEqual(2);
  });

  it('returns -3 for both DYNAMIC_OVERFLOW_ROUTE_ID (1) and UNMATCHED_ROUTE_ID (0) across all matcher lanes', () => {
    const buildOverflowEntry = (pattern: string, routeId: number): HandlerEntry => ({
      handler: noop,
      paramNames: pattern.includes(':') ? ['id'] : [],
      middleware: [],
      routeId,
      routePattern: pattern,
      autoHead: false,
    });

    const cases = [
      { sentinel: DYNAMIC_OVERFLOW_ROUTE_ID, label: 'overflow-1' },
      { sentinel: UNMATCHED_ROUTE_ID, label: 'unmatched-0' },
    ];

    for (const { sentinel } of cases) {
      const root = createNode('');
      const staticGet = new Map<string, HandlerEntry>();
      const staticPost = new Map<string, HandlerEntry>();
      const staticRoutes: StaticRouteMap = new Map([['GET', staticGet], ['POST', staticPost]]);

      const staticEntry = buildOverflowEntry('/static', sentinel);
      staticGet.set('/static', staticEntry);
      const staticNode = createNode('static', NodeType.STATIC);
      staticNode.handlers.set('GET', staticEntry);
      staticNode.getEntry = staticEntry;
      root.children.set('static', staticNode);

      const paramEntry = buildOverflowEntry('/users/:id', sentinel);
      const usersNode = createNode('users', NodeType.STATIC);
      const idNode = createNode(':id', NodeType.PARAM);
      idNode.paramName = 'id';
      idNode.handlers.set('GET', paramEntry);
      idNode.getEntry = paramEntry;
      usersNode.paramChild = idNode;
      root.children.set('users', usersNode);

      const wildEntry = buildOverflowEntry('/files/*', sentinel);
      const filesNode = createNode('files', NodeType.STATIC);
      const wildNode = createNode('*', NodeType.WILDCARD);
      wildNode.handlers.set('GET', wildEntry);
      wildNode.getEntry = wildEntry;
      filesNode.wildcardChild = wildNode;
      root.children.set('files', filesNode);

      const irRoutes: CompiledRouteIR[] = [
        {
          id: sentinel,
          method: 'GET',
          pattern: '/static',
          handler: noop,
          middleware: [],
          params: [],
          paramCount: 0,
          hasWildcard: false,
          hasConstrainedParams: false,
          hasMountPrefix: false,
          hasRouteMiddleware: false,
          autoHead: false,
          caps: 0,
        },
      ];

      const state: MatchState = {
        root,
        staticRoutes,
        staticGet,
        staticPost,
        hasParamRoutes: true,
        caseSensitive: false,
        strict: false,
        decode: true,
        routerMiddleware: [],
      };

      const matcher = createCompiledMatcher(state, irRoutes);

      expect(matcher.matchRouteId!('GET', '/static', makeCtx('/static', 'GET'))).toBe(-3);
      expect(matcher.matchRouteId!('GET', '//static/', makeCtx('//static/', 'GET'))).toBe(-3);
      expect(matcher.matchRouteId!('GET', '/STATIC', makeCtx('/STATIC', 'GET'))).toBe(-3);
      expect(matcher.matchRouteId!('GET', '/users/42', makeCtx('/users/42', 'GET'))).toBe(-3);
      expect(matcher.matchRouteId!('GET', '/files/a/b', makeCtx('/files/a/b', 'GET'))).toBe(-3);

      const ctxSkipped = makeCtx('/users/42', 'GET');
      ctxSkipped.params = EMPTY_PARAMS;
      expect(matcher.matchRouteId!('GET', '/users/42', ctxSkipped)).toBe(-3);
    }

    for (const sentinel of [DYNAMIC_OVERFLOW_ROUTE_ID, UNMATCHED_ROUTE_ID]) {
      const root = createNode('', NodeType.STATIC);
      const staticRoutes: StaticRouteMap = new Map();
      const staticGet = new Map<string, HandlerEntry>();
      const staticPost = new Map<string, HandlerEntry>();

      const ovfNode = createNode('overflow', NodeType.STATIC);
      root.children.set('overflow', ovfNode);

      const alphaNode = createNode('alpha', NodeType.STATIC);
      const alphaEntry: HandlerEntry = {
        handler: noop,
        middleware: [],
        routePattern: '/overflow/alpha',
        routeId: sentinel,
        params: [],
      };
      alphaNode.handlers.set('GET', alphaEntry);
      ovfNode.children.set('alpha', alphaNode);

      const betaNode = createNode('beta', NodeType.STATIC);
      const betaEntry: HandlerEntry = {
        handler: noop,
        middleware: [],
        routePattern: '/overflow/beta',
        routeId: sentinel,
        params: [],
      };
      betaNode.handlers.set('GET', betaEntry);
      ovfNode.children.set('beta', betaNode);

      staticGet.set('/overflow/alpha', alphaEntry);
      staticGet.set('/overflow/beta', betaEntry);
      staticRoutes.set('GET', staticGet);

      const dynNode = createNode(':id', NodeType.PARAM, 'id');
      const dynEntry: HandlerEntry = {
        handler: noop,
        middleware: [],
        routePattern: '/overflow/dyn/:id',
        routeId: sentinel,
        params: [{ name: 'id', index: 2 }],
      };
      const dynParent = createNode('dyn', NodeType.STATIC);
      dynParent.paramChild = dynNode;
      dynNode.handlers.set('GET', dynEntry);
      ovfNode.children.set('dyn', dynParent);

      const otherNode = createNode(':id', NodeType.PARAM, 'id');
      const otherEntry: HandlerEntry = {
        handler: noop,
        middleware: [],
        routePattern: '/overflow/other/:id',
        routeId: sentinel,
        params: [{ name: 'id', index: 2 }],
      };
      const otherParent = createNode('other', NodeType.STATIC);
      otherParent.paramChild = otherNode;
      otherNode.handlers.set('GET', otherEntry);
      ovfNode.children.set('other', otherParent);

      const irRoutes: CompiledRouteIR[] = [
        {
          id: sentinel,
          method: 'GET',
          pattern: '/overflow/alpha',
          handler: noop,
          middleware: [],
          params: [],
          paramCount: 0,
          hasWildcard: false,
          hasConstrainedParams: false,
          hasMountPrefix: false,
          hasRouteMiddleware: false,
          autoHead: false,
          caps: 0,
        },
        {
          id: sentinel,
          method: 'GET',
          pattern: '/overflow/beta',
          handler: noop,
          middleware: [],
          params: [],
          paramCount: 0,
          hasWildcard: false,
          hasConstrainedParams: false,
          hasMountPrefix: false,
          hasRouteMiddleware: false,
          autoHead: false,
          caps: 0,
        },
        {
          id: sentinel,
          method: 'GET',
          pattern: '/overflow/dyn/:id',
          handler: noop,
          middleware: [],
          params: [{ name: 'id', index: 2 }],
          paramCount: 1,
          hasWildcard: false,
          hasConstrainedParams: false,
          hasMountPrefix: false,
          hasRouteMiddleware: false,
          autoHead: false,
          caps: 0,
        },
        {
          id: sentinel,
          method: 'GET',
          pattern: '/overflow/other/:id',
          handler: noop,
          middleware: [],
          params: [{ name: 'id', index: 2 }],
          paramCount: 1,
          hasWildcard: false,
          hasConstrainedParams: false,
          hasMountPrefix: false,
          hasRouteMiddleware: false,
          autoHead: false,
          caps: 0,
        },
      ];

      const matcher = createCompiledMatcher(
        {
          root,
          staticRoutes,
          staticGet,
          staticPost,
          hasParamRoutes: true,
          caseSensitive: false,
          strict: false,
          decode: true,
          routerMiddleware: [],
        },
        irRoutes
      );

      expect(matcher.match('GET', '/overflow/alpha')?.route.pattern).toBe('/overflow/alpha');
      expect(matcher.match('GET', '/OVERFLOW/ALPHA')?.route.pattern).toBe('/overflow/alpha');
      expect(matcher.match('GET', '/overflow/beta')?.route.pattern).toBe('/overflow/beta');
      expect(matcher.match('GET', '/overflow/dyn/42')?.route.pattern).toBe('/overflow/dyn/:id');
      expect(matcher.match('GET', '/overflow/other/99')?.route.pattern).toBe('/overflow/other/:id');
      expect(matcher.matchRouteId!('GET', '/overflow/alpha', makeCtx('/overflow/alpha', 'GET'), false)).toBe(-3);
      expect(matcher.matchRouteId!('GET', '/overflow/alpha', makeCtx('/overflow/alpha', 'GET'), true)).toBe(-1);
    }

    const unsafeRouter = createRouter();
    unsafeRouter.put('/files/../secret', noop);
    const unsafeMatcher = unsafeRouter.compileMatcher();
    expect(unsafeMatcher.hasUnsafeStaticKey).toBe(true);
    expect(unsafeMatcher.matchRouteId!('PUT', '/files/../secret', makeCtx('/files/../secret', 'PUT'))).toBe(-2);
  });
});
