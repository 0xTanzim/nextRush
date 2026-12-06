import type { Context, RouteHandler } from '@nextrush/types';
import { createRouter, Router } from '../../router';

function h(tag: string): RouteHandler {
  const fn = (async (_ctx: Context) => {}) as RouteHandler & { tag: string };
  fn.tag = tag;
  return fn;
}

export interface Probe {
  method: string;
  path: string;
}

export interface RouteSet {
  name: string;
  build: () => Router;
  probes: Probe[];
}

export interface SerializedMatch {
  matched: boolean;
  handlerTag: string | null;
  params: Array<[string, string]>;
  hasExecutor: boolean;
}

export function serializeMatch(router: Router, method: string, path: string): SerializedMatch {
  const result = router.match(method as never, path);
  if (!result) {
    return { matched: false, handlerTag: null, params: [], hasExecutor: false };
  }
  const handler = result.handler as (RouteHandler & { tag?: string }) | undefined;
  const params = Object.keys(result.params)
    .sort()
    .map((k) => [k, result.params[k]] as [string, string]);
  return {
    matched: true,
    handlerTag: handler?.tag ?? null,
    params,
    hasExecutor: typeof result.executor === 'function',
  };
}

function buildDefault(): Router {
  const r = createRouter();
  r.get('/', h('root'));
  r.get('/users', h('users'));
  r.get('/users/me', h('users.me'));
  r.get('/users/:id', h('users.id'));
  r.get('/a/b/c', h('a.b.c'));
  r.get('/a/:x/c', h('a.x.c'));
  r.get('/a/b/d', h('a.b.d'));
  r.get('/a/:x/b/:y', h('a.x.b.y'));
  r.get('/p/me', h('p.me'));
  r.get('/p/:id', h('p.id'));
  r.get('/p/*', h('p.star'));
  r.get('/files/*', h('files.star'));
  r.get('/g/:x/*', h('g.x.star'));
  r.post('/users', h('users.post'));
  return r;
}

function buildCaseSensitive(): Router {
  const r = createRouter({ caseSensitive: true });
  r.get('/Users/:id', h('cs.users.id'));
  r.get('/Static', h('cs.static'));
  return r;
}

function buildStrict(): Router {
  const r = createRouter({ strict: true });
  r.get('/strict', h('strict.static'));
  r.get('/strict/:id', h('strict.id'));
  return r;
}

function buildDecodeOff(): Router {
  const r = createRouter({ decode: false });
  r.get('/raw/:id', h('raw.id'));
  r.get('/raw/*', h('raw.star'));
  return r;
}

function buildAll(): Router {
  const r = createRouter();
  r.all('/any', h('any'));
  return r;
}

function buildPrefix(): Router {
  const r = createRouter({ prefix: '/api' });
  r.get('/health', h('api.health'));
  r.get('/items/:id', h('api.items.id'));
  return r;
}

function buildMount(): Router {
  const child = createRouter();
  child.get('/x', h('mount.x'));
  child.get('/:p', h('mount.p'));
  const parent = createRouter();
  parent.mount('/sub', child);
  return parent;
}

function buildGroup(): Router {
  const r = createRouter();
  r.group('/g', (g) => {
    g.get('/y', h('group.y'));
    g.get('/:z', h('group.z'));
  });
  return r;
}

function buildBacktrack(): Router {
  const r = createRouter();
  r.get('/bt/:x/c', h('bt.x.c'));
  r.get('/bt/b/d', h('bt.b.d'));
  r.get('/w/:x/deep', h('w.x.deep'));
  r.get('/w/*', h('w.star'));
  return r;
}

export const ROUTE_SETS: RouteSet[] = [
  {
    name: 'default',
    build: buildDefault,
    probes: [
      { method: 'GET', path: '/' },
      { method: 'GET', path: '/users' },
      { method: 'GET', path: '/users/' },
      { method: 'GET', path: '/users/me' },
      { method: 'GET', path: '/users/42' },
      { method: 'GET', path: '/users/42/' },
      { method: 'GET', path: '/Users/AbC' },
      { method: 'GET', path: '/users/a%20b' },
      { method: 'GET', path: '/users/a%2Fb' },
      { method: 'GET', path: '/users/a%2Eb' },
      { method: 'GET', path: '/users/%zz' },
      { method: 'GET', path: '/users/%' },
      { method: 'GET', path: '/users/%2' },
      { method: 'GET', path: '/users/\u00dcrl' },
      { method: 'GET', path: '/a/b/c' },
      { method: 'GET', path: '/a/b/c/' },
      { method: 'GET', path: '/a/b/d' },
      { method: 'GET', path: '/a/b/x' },
      { method: 'GET', path: '/a/1/b/2' },
      { method: 'GET', path: '/p/me' },
      { method: 'GET', path: '/p/other' },
      { method: 'GET', path: '/p/a/b/c' },
      { method: 'GET', path: '/files/A/b/c' },
      { method: 'GET', path: '/files' },
      { method: 'GET', path: '/files/' },
      { method: 'GET', path: '/g/1/b/c' },
      { method: 'GET', path: '/users?q=1' },
      { method: 'GET', path: '/users/42?x=y' },
      { method: 'GET', path: '//a//b//c' },
      { method: 'GET', path: '///' },
      { method: 'GET', path: '/nope' },
      { method: 'POST', path: '/users' },
      { method: 'POST', path: '/users/me' },
      { method: 'DELETE', path: '/users/42' },
      { method: 'GET', path: `/deep/${Array.from({ length: 200 }, (_, i) => `s${i}`).join('/')}` },
    ],
  },
  {
    name: 'caseSensitive',
    build: buildCaseSensitive,
    probes: [
      { method: 'GET', path: '/Users/AbC' },
      { method: 'GET', path: '/users/abc' },
      { method: 'GET', path: '/Static' },
      { method: 'GET', path: '/static' },
    ],
  },
  {
    name: 'strict',
    build: buildStrict,
    probes: [
      { method: 'GET', path: '/strict' },
      { method: 'GET', path: '/strict/' },
      { method: 'GET', path: '/strict/42' },
      { method: 'GET', path: '/strict/42/' },
    ],
  },
  {
    name: 'decodeOff',
    build: buildDecodeOff,
    probes: [
      { method: 'GET', path: '/raw/a%20b' },
      { method: 'GET', path: '/raw/a%2Fb' },
      { method: 'GET', path: '/raw/x/y/z' },
    ],
  },
  {
    name: 'all',
    build: buildAll,
    probes: [
      { method: 'GET', path: '/any' },
      { method: 'POST', path: '/any' },
      { method: 'PUT', path: '/any' },
      { method: 'DELETE', path: '/any' },
      { method: 'PATCH', path: '/any' },
      { method: 'HEAD', path: '/any' },
      { method: 'OPTIONS', path: '/any' },
    ],
  },
  {
    name: 'prefix',
    build: buildPrefix,
    probes: [
      { method: 'GET', path: '/api/health' },
      { method: 'GET', path: '/health' },
      { method: 'GET', path: '/api/items/7' },
    ],
  },
  {
    name: 'mount',
    build: buildMount,
    probes: [
      { method: 'GET', path: '/sub/x' },
      { method: 'GET', path: '/sub/other' },
    ],
  },
  {
    name: 'group',
    build: buildGroup,
    probes: [
      { method: 'GET', path: '/g/y' },
      { method: 'GET', path: '/g/other' },
    ],
  },
  {
    name: 'backtrack',
    build: buildBacktrack,
    probes: [
      { method: 'GET', path: '/bt/b/c' },
      { method: 'GET', path: '/bt/b/d' },
      { method: 'GET', path: '/bt/z/c' },
      { method: 'GET', path: '/w/foo/other' },
      { method: 'GET', path: '/w/foo/deep' },
      { method: 'GET', path: '/w/a/b/c' },
    ],
  },
];

export function computeGolden(): Record<string, SerializedMatch> {
  const out: Record<string, SerializedMatch> = {};
  for (const set of ROUTE_SETS) {
    const router = set.build();
    for (const probe of set.probes) {
      const key = `${set.name} ${probe.method} ${probe.path}`;
      out[key] = serializeMatch(router, probe.method, probe.path);
    }
  }
  return out;
}
