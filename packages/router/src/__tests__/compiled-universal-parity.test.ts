import { createApp } from '@nextrush/core';
import type { Application } from '@nextrush/core';
import type { Context, Middleware, RouteHandler } from '@nextrush/types';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRouter, type Router } from '../router';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD';

const METHODS: Method[] = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD'];
const SEGMENTS = ['users', 'items', 'Hello', 'a-b', 'café', '42'];

interface RouteSpec {
  readonly method: Method;
  readonly pattern: string;
  readonly kind: 'static' | 'param' | 'int' | 'wildcard';
  readonly withMiddleware: boolean;
  readonly asyncHandler: boolean;
}

function echoHandler(spec: RouteSpec): RouteHandler {
  const handler: RouteHandler = (ctx: Context) => {
    const body = {
      path: ctx.path,
      originalPath: ctx.originalPath,
      params: ctx.params,
      pattern: spec.pattern,
    };
    if (spec.asyncHandler) {
      return Promise.resolve().then(() => ctx.json(body));
    }
    return ctx.json(body);
  };
  return handler;
}

function stageMiddleware(): Middleware {
  return (ctx: Context, next?: () => Promise<void>) => {
    ctx.set('x-stage', '1');
    return next !== undefined ? next() : Promise.resolve();
  };
}

function buildApp(
  router: Router,
  forceLegacy: boolean,
  globals: { readonly pre: boolean; readonly post: boolean; readonly preResponder: boolean }
): Application {
  const app = createApp({ router });
  if (globals.pre) {
    app.use((ctx: Context, next?: () => Promise<void>) => {
      ctx.set('x-pre', '1');
      return next !== undefined ? next() : Promise.resolve();
    });
  }
  if (globals.preResponder) {
    app.use((ctx: Context, next?: () => Promise<void>) => {
      if (ctx.path === '/preonly') {
        ctx.set('x-pre-responder', '1');
        ctx.json({ pre: true });
        return Promise.resolve();
      }
      return next !== undefined ? next() : Promise.resolve();
    });
  }
  if (forceLegacy) {
    const legacy = app as unknown as { _compileCallback: () => (ctx: Context) => Promise<void> };
    (app as unknown as { callback: () => (ctx: Context) => Promise<void> }).callback = () =>
      legacy._compileCallback();
  }
  if (globals.post) {
    app.use(async (ctx: Context, next?: () => Promise<void>) => {
      await (next !== undefined ? next() : Promise.resolve());
      if (!ctx.responded) ctx.set('x-post-miss', '1');
      ctx.set('x-post', '1');
      ctx.set('x-post-status', String(ctx.status));
    });
  }
  return app;
}

function registerRoutes(router: Router, specs: readonly RouteSpec[]): void {
  for (const spec of specs) {
    const entries: Array<RouteHandler | Middleware> = [];
    if (spec.withMiddleware) entries.push(stageMiddleware());
    entries.push(echoHandler(spec));
    const method = spec.method.toLowerCase() as 'get' | 'post' | 'put' | 'delete' | 'patch' | 'head';
    (router[method] as (...args: unknown[]) => unknown)(spec.pattern, ...entries);
  }
}

function mutatePath(path: string, mutation: number): string {
  switch (mutation % 7) {
    case 0:
      return path;
    case 1:
      return path.replace(/[a-z]/, (c) => c.toUpperCase());
    case 2:
      return path.endsWith('/') ? path.slice(0, -1) : `${path}/`;
    case 3:
      return path.replace('42', '4a2');
    case 4:
      return `${path}/../evil`;
    case 5:
      return path.replace('/', '//');
    default:
      return path.replace('/', '/./');
  }
}

const routeSpecArb: fc.Arbitrary<RouteSpec> = fc
  .record({
    method: fc.constantFrom(...METHODS),
    seg: fc.constantFrom(...SEGMENTS),
    kind: fc.constantFrom('static', 'param', 'int', 'wildcard') as fc.Arbitrary<RouteSpec['kind']>,
    withMiddleware: fc.boolean(),
    asyncHandler: fc.boolean(),
  })
  .map(({ method, seg, kind, withMiddleware, asyncHandler }) => {
    let pattern: string;
    if (kind === 'param') pattern = `/${seg}/:id`;
    else if (kind === 'int') pattern = `/${seg}/:id<int>`;
    else if (kind === 'wildcard') pattern = `/${seg}/*`;
    else pattern = `/${seg}`;
    return { method, pattern, kind, withMiddleware, asyncHandler };
  });

const tableArb = fc.record({
  caseSensitive: fc.boolean(),
  strict: fc.boolean(),
  decode: fc.boolean(),
  specs: fc.array(routeSpecArb, { minLength: 1, maxLength: 4 }),
  preGlobal: fc.boolean(),
  postGlobal: fc.boolean(),
  preResponder: fc.boolean(),
  mount: fc.boolean(),
  requestSeed: fc.integer({ min: 0, max: 1_000_000 }),
  requestMethod: fc.constantFrom(...METHODS),
  mutation: fc.integer({ min: 0, max: 6 }),
});

function concretePath(spec: RouteSpec): string {
  if (spec.kind === 'param' || spec.kind === 'int') return spec.pattern.replace(':id<int>', '42').replace(':id', '42');
  if (spec.kind === 'wildcard') return spec.pattern.replace('/*', '/deep/path');
  return spec.pattern;
}

describe('universal fetch compiled dispatch parity with legacy callback', () => {
  it('produces identical status, body, and stage headers across randomized tables and paths', async () => {
    await fc.assert(
      fc.asyncProperty(tableArb, async (table) => {
        const seen = new Set<string>();
        const specs = table.specs.filter((spec) => {
          const key = `${spec.method} ${spec.pattern}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

        const makeRouter = (): Router => {
          const router = createRouter({
            caseSensitive: table.caseSensitive,
            strict: table.strict,
            decode: table.decode,
          });
          if (table.mount) {
            const sub = createRouter({
              caseSensitive: table.caseSensitive,
              strict: table.strict,
              decode: table.decode,
            });
            registerRoutes(sub, specs);
            router.mount('/api', sub);
          } else {
            registerRoutes(router, specs);
          }
          return router;
        };

        const globals = { pre: table.preGlobal, post: table.postGlobal, preResponder: table.preResponder };
        const compiledApp = buildApp(makeRouter(), false, globals);
        const legacyApp = buildApp(makeRouter(), true, globals);

        const probes: Array<{ method: Method; path: string }> = specs.map((spec) => ({
          method: table.requestMethod,
          path: mutatePath(table.mount ? `/api${concretePath(spec)}` : concretePath(spec), table.mutation),
        }));
        if (table.mount) {
          probes.push({ method: table.requestMethod, path: mutatePath(concretePath(specs[0]!), table.mutation) });
        }
        probes.push({ method: table.requestMethod, path: '/nope/../x' });
        probes.push({ method: 'GET', path: '/missing' });
        probes.push({ method: 'GET', path: '/preonly' });

        for (const probe of probes) {
          const url = `http://localhost${probe.path}`;
          const init: RequestInit = { method: probe.method };
          const [compiledRes, legacyRes] = await Promise.all([
            compiledApp.fetch(new Request(url, init)),
            legacyApp.fetch(new Request(url, init)),
          ]);
          const label = `${probe.method} ${probe.path} cs=${table.caseSensitive} strict=${table.strict} decode=${table.decode} routes=${specs.map((s) => `${s.method} ${s.pattern}`).join(' | ')}`;
          expect(compiledRes.status, label).toBe(legacyRes.status);
          expect(compiledRes.headers.get('x-stage'), label).toBe(legacyRes.headers.get('x-stage'));
          expect(compiledRes.headers.get('x-pre'), label).toBe(legacyRes.headers.get('x-pre'));
          expect(compiledRes.headers.get('x-post'), label).toBe(legacyRes.headers.get('x-post'));
          expect(compiledRes.headers.get('x-post-miss'), label).toBe(
            legacyRes.headers.get('x-post-miss')
          );
          expect(compiledRes.headers.get('x-post-status'), label).toBe(
            legacyRes.headers.get('x-post-status')
          );
          expect(compiledRes.headers.get('x-pre-responder'), label).toBe(
            legacyRes.headers.get('x-pre-responder')
          );
          if (probe.method !== 'HEAD') {
            expect(await compiledRes.text(), label).toBe(await legacyRes.text());
          }
        }
      }),
      { numRuns: 200, seed: 0xc0ffee }
    );
  });
});
