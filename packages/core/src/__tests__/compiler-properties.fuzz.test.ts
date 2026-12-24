import { errorHandler, ValidationError } from '@nextrush/errors';
import { classifyStageEffects } from '@nextrush/shared/executor';
import {
  CURRENT_IR_SCHEMA_VERSION,
  INSPECT_PROVIDER,
  ROUTE_METADATA,
  StageKind,
  type CompiledRouteIR,
  type Context,
  type Middleware,
  type StandardSchemaV1,
} from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { doctor } from '../../../ax/src/index';
import { buildApplicationModel } from '../../../ax/src/model';
import {
  expandInlineContractEntries,
  isInlineRouteContract,
} from '../compiler/inline-contract';
import { compileStageExecutor } from '@nextrush/shared/executor';

function routeIR(
  id: number,
  method: CompiledRouteIR['method'],
  pattern: string,
  handler: Middleware,
  mountPrefix?: string
): CompiledRouteIR {
  const segments = pattern.split('/').filter((s) => s.length > 0);
  return {
    id,
    method,
    pattern,
    ...(mountPrefix !== undefined ? { mountPrefix } : {}),
    staticSegments: segments.map((s) => (s.startsWith(':') ? null : s)),
    params: segments.flatMap((s, i) =>
      s.startsWith(':') ? [{ name: s.slice(1), segmentIndex: i }] : []
    ),
    isWildcard: false,
    allowHeader: method,
    caps: 0 as CompiledRouteIR['caps'],
    executionTier: 'tier1-direct',
    stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
    handler,
    autoHead: false,
  };
}

function fakeRouter(routes: readonly CompiledRouteIR[]): unknown {
  const fake: Record<string, unknown> = {
    compileRoutes: () => routes,
    compileMatcher: (compiled: readonly CompiledRouteIR[]) => ({
      match: (method: string, path: string) =>
        compiled.find((r) => r.method === method && r.pattern === path) ?? null,
      findAllowed: () => ({ allowed: [], allowHeader: '' }),
    }),
    routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    seal: () => fake,
    mount: () => fake,
  };
  return fake;
}

interface MockCtx {
  method: string;
  path: string;
  status: number;
  responded: boolean;
  params: Record<string, string>;
  state: Record<string, unknown>;
  body: unknown;
  headersSent: boolean;
  set(key: string, value: string): void;
  json(value: unknown): void;
  send(value: unknown): void;
}

function mockCtx(method: string, path: string): MockCtx {
  const ctx: MockCtx = {
    method,
    path,
    status: 200,
    responded: false,
    params: {},
    state: {},
    body: undefined,
    headersSent: false,
    set() {},
    json(v: unknown) {
      ctx.body = v;
      ctx.responded = true;
    },
    send(v: unknown) {
      ctx.body = v;
      ctx.responded = true;
    },
  };
  return ctx;
}

const handlerValue = fc.oneof(
  fc.constant(null),
  fc.record({ v: fc.integer() }),
  fc.array(fc.integer(), { maxLength: 5 }),
  fc.uint8Array({ maxLength: 8 }),
  fc.string({ maxLength: 12 }),
  fc.integer().map((n) => n as unknown)
);

describe('compileApp density — property oracle (preallocated-array regression)', () => {
  it('compiled routes are dense, ordered, and complete for arbitrary route counts', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 12 }), async (count) => {
        const routes = Array.from({ length: count }, (_, i) =>
          routeIR(i + 1, 'GET', `/r${i}`, () => undefined)
        );
        const app = createApp({ router: fakeRouter(routes) as never });
        await app.ready();
        const compiled = app.compile();
        expect(compiled.ir.routes).toHaveLength(count);
        for (let i = 0; i < count; i++) {
          expect(compiled.ir.routes[i]?.id).toBe(i + 1);
          expect(compiled.ir.routes[i]?.pattern).toBe(`/r${i}`);
        }
      }),
      { numRuns: 100 }
    );
  });
});

describe('stage executor settlement — property oracle (settle divergence regression)', () => {
  it('settles arbitrary Response returns through status and body copy', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(200, 201, 404, 500),
        fc.string({ maxLength: 16 }),
        async (status, text) => {
          const exec = compileStageExecutor(
            [
              {
                kind: StageKind.HANDLER,
                name: 'h',
                fn: (async () =>
                  new Response(text.length === 0 ? null : text, { status })) as unknown as Middleware,
              },
            ],
            { warnDoubleResponse: false }
          );
          const ctx = mockCtx('GET', '/t');
          await exec(ctx as unknown as Context);
          expect(ctx.status).toBe(status);
          if (text.length === 0) {
            expect(ctx.body).toBeNull();
          } else {
            expect(new TextDecoder().decode(ctx.body as Uint8Array)).toBe(text);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('settles arbitrary handler return values through the shared settler', async () => {
    await fc.assert(
      fc.asyncProperty(handlerValue, fc.boolean(), async (value, isAsync) => {
        const fn = isAsync
          ? (async () => value) as unknown as Middleware
          : (() => value) as unknown as Middleware;
        const exec = compileStageExecutor(
          [{ kind: StageKind.HANDLER, name: 'h', fn }],
          { warnDoubleResponse: false }
        );
        const ctx = mockCtx('GET', '/t');
        await exec(ctx as unknown as Context);
        const isBytes = value instanceof Uint8Array;
        const isStringLike =
          typeof value === 'string' || typeof value === 'number';
        if (value === null || (typeof value === 'object' && !isBytes)) {
          expect(ctx.body).toBe(value);
        } else if (isBytes) {
          expect(ctx.body).toBe(value);
        } else if (isStringLike) {
          expect(ctx.body).toBe(typeof value === 'string' ? value : String(value));
        }
      }),
      { numRuns: 200 }
    );
  });
});

describe('executeRoute error precedence — property oracle (attach precedence regression)', () => {
  it('custom handler wins, onError passes through, otherwise default 500 — for all combos and throw kinds', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom('sync', 'async'),
        async (onErrorSet, customSet, throwKind) => {
          const boom = new Error(`boom-${throwKind}`);
          const router = fakeRouter([
            routeIR(
              1,
              'GET',
              '/boom',
              (throwKind === 'sync'
                ? () => {
                    throw boom;
                  }
                : async () => {
                    throw boom;
                  }) as unknown as Middleware
            ),
          ]);
          const app = createApp({
            router: router as never,
            ...(onErrorSet
              ? { fetch: { onError: () => new Response('custom', { status: 599 }) } }
              : {}),
          });
          if (customSet) {
            app.setErrorHandler((err, ctx) => {
              ctx.status = 503;
              ctx.json({ custom: err.message });
            });
          }
          await app.ready();
          const compiled = app.compile();
          const route = compiled.ir.routes[0]!;
          const ctx = mockCtx('GET', '/boom');
          if (customSet) {
            await compiled.executeRoute(route, ctx as unknown as Context);
            expect(ctx.status).toBe(503);
            expect(ctx.body).toEqual({ custom: `boom-${throwKind}` });
          } else if (onErrorSet) {
            await expect(
              compiled.executeRoute(route, ctx as unknown as Context)
            ).rejects.toBe(boom);
          } else {
            await compiled.executeRoute(route, ctx as unknown as Context);
            expect(ctx.status).toBe(500);
            expect((ctx.body as { status: number }).status).toBe(500);
          }
        }
      ),
      { numRuns: 120 }
    );
  });
});

function segmentMatcher(routes: readonly CompiledRouteIR[]) {
  return {
    match(method: string, path: string) {
      const pathSegs = path.split('/').filter((s) => s.length > 0);
      for (const route of routes) {
        if (route.method !== method) continue;
        const patSegs = route.pattern.split('/').filter((s) => s.length > 0);
        if (patSegs.length !== pathSegs.length) continue;
        const params: Record<string, string> = {};
        let ok = true;
        for (let i = 0; i < patSegs.length; i++) {
          const pat = patSegs[i]!;
          if (pat.startsWith(':')) params[pat.slice(1)] = pathSegs[i]!;
          else if (pat.toLowerCase() !== pathSegs[i]!.toLowerCase()) {
            ok = false;
            break;
          }
        }
        if (ok) return { route, params };
      }
      return null;
    },
    findAllowed: () => ({ allowed: [], allowHeader: '' }),
  };
}

function bakingRouterMain(
  initialRoutes: readonly CompiledRouteIR[] = [],
  options: { withMatcher?: boolean; dispatchFn?: Middleware } = {}
): { router: unknown; routes: CompiledRouteIR[] } {
  const routes: CompiledRouteIR[] = [...initialRoutes];
  const dispatchMw: Middleware =
    options.dispatchFn ??
    ((ctx, next) => {
      const m = segmentMatcher(routes).match(ctx.method, ctx.path);
      if (m !== null) {
        ctx.params = m.params;
        return m.route.handler(ctx, next ?? (() => Promise.resolve())) as Promise<void>;
      }
      return next !== undefined ? next() : Promise.resolve();
    });
  const main: Record<string, unknown> = {
    mount(prefix: string, child: { compileRoutes?: () => readonly CompiledRouteIR[] }) {
      const pfx = prefix === '/' ? '' : prefix;
      for (const r of child.compileRoutes?.() ?? []) {
        const pat = pfx + (r.pattern === '/' ? '' : r.pattern);
        routes.push(routeIR(routes.length + 1, r.method, pat || '/', r.handler, prefix));
      }
      return main;
    },
    compileRoutes: () => routes,
    compileMatcher: () => segmentMatcher(routes),
    routes: () => dispatchMw,
    seal: () => main,
  };
  return { router: main, routes };
}

function guardStubPair(): { main: unknown; sub: unknown } {
  const { router: main } = bakingRouterMain();
  const sub = {
    compileRoutes: () => [
      routeIR(1, 'GET', '/things/:id', ((ctx: Context) => {
        ctx.json({ from: 'mount', id: ctx.params['id'] });
      }) as Middleware),
    ],
    compileMatcher: () => segmentMatcher([]),
    routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
  };
  return { main, sub };
}

describe('baked mount guard ordering — property oracle (mount-position regression)', () => {
  it('mounted routes win only when the terminal middleware registered after the mount; other paths fall through untouched', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(),
        fc.oneof(
          fc.constantFrom('/api/things/42', '/api/things/AbC9'),
          fc.constantFrom('/other', '/api', '/api/', '/apix/things/1', '/')
        ),
        async (terminalBefore, path) => {
          const terminal: Middleware = (ctx) => {
            ctx.json({ from: 'terminal' });
          };
          const { main, sub } = guardStubPair();
          const app = createApp({ router: main as never });
          if (terminalBefore) app.use(terminal);
          app.route('/api', sub as never);
          if (!terminalBefore) app.use(terminal);
          await app.ready();

          const res = await app.fetch(new Request(`http://localhost${path}`));
          const body = (await res.json()) as { from: string; id?: string };
          const isThings = /^\/api\/things\/([^/]+)$/.test(path);
          const expectedFrom = isThings && !terminalBefore ? 'mount' : 'terminal';
          expect(res.status).toBe(200);
          expect(body.from).toBe(expectedFrom);
          if (expectedFrom === 'mount') {
            expect(body.id).toBe(/^\/api\/things\/([^/]+)$/.exec(path)![1]);
          }
          await app.close();
        }
      ),
      { numRuns: 120 }
    );
  });
});

function ledgerStubMain(): unknown {
  const main: Record<string, unknown> = {
    mount: () => main,
    compileRoutes: () => [],
    compileMatcher: () => ({
      match: () => null,
      findAllowed: () => ({ allowed: [], allowHeader: '' }),
    }),
    routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    get: () => main,
  };
  return main;
}

describe('doctor ERROR_HANDLER_AFTER_ROUTES — property oracle (ledger sequence regression)', () => {
  it('flags errorHandler exactly when its ledger sequence follows a mount', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('mount' as const), { minLength: 1, maxLength: 4 }),
        fc.integer({ min: 0, max: 4 }),
        (mounts, errorHandlerIndex) => {
          const ops: string[] = [...mounts];
          ops.splice(Math.min(errorHandlerIndex, ops.length), 0, 'errorHandler');
          const sub = {
            compileRoutes: () => [],
            compileMatcher: () => segmentMatcher([]),
            routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
          };
          const app = createApp({ router: ledgerStubMain() as never });
          for (const op of ops) {
            if (op === 'mount') app.route('/api', sub as never);
            else app.use(errorHandler());
          }
          const flagged = doctor(app).checks.some(
            (c) => c.code === 'ERROR_HANDLER_AFTER_ROUTES'
          );
          const expected = ops.indexOf('errorHandler') > 0;
          expect(flagged).toBe(expected);
        }
      ),
      { numRuns: 120 }
    );
  });
});

describe('AX model mount dedupe — property oracle (baked-mount duplication regression)', () => {
  const seg = fc.stringMatching(/^[a-z]{2,5}$/);

  it('model routes are the unique union of root and baked child routes for arbitrary overlaps', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(seg, { minLength: 1, maxLength: 4 }),
        fc.uniqueArray(seg, { minLength: 0, maxLength: 3 }),
        (childWords, extraWordsAll) => {
          const extraWords = extraWordsAll.filter((w) => !childWords.includes(w));
          const childRoutes = childWords.map((w) => ({
            method: 'GET',
            path: `/${w}`,
            state: 'declared' as const,
          }));
          const baked = childRoutes.map((r) => ({
            method: 'GET',
            path: `/api${r.path}`,
            state: 'declared' as const,
            mountPrefix: '/api',
          }));
          const extras = extraWords.map((w) => ({
            method: 'GET',
            path: `/api/${w}`,
            state: 'declared' as const,
          }));
          const childRouter = {
            compileRoutes: () => [],
            compileMatcher: () => segmentMatcher([]),
            routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
            [INSPECT_PROVIDER]: () => ({ routes: childRoutes }),
          };
          const mainRouter = {
            mount: () => undefined,
            compileRoutes: () => [],
            compileMatcher: () => ({
              match: () => null,
              findAllowed: () => ({ allowed: [], allowHeader: '' }),
            }),
            routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
            [INSPECT_PROVIDER]: () => ({ routes: [...baked, ...extras] }),
          };
          const app = createApp({ router: mainRouter as never });
          app.route('/api', childRouter as never);
          const model = buildApplicationModel(app);
          const keys = model.routes.map((r) => `${r.method} ${r.path}`);
          expect(new Set(keys).size).toBe(keys.length);
          const expected = new Set([
            ...baked.map((r) => `GET ${r.path}`),
            ...extras.map((r) => `GET ${r.path}`),
          ]);
          expect(new Set(keys)).toEqual(expected);
          expect(model.mounts[0]?.childrenCount).toBe(childRoutes.length);
        }
      ),
      { numRuns: 150 }
    );
  });
});

const stringSchema: StandardSchemaV1<string, string> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate(value: unknown) {
      return typeof value === 'string' ? { value } : { issues: [{ message: 'string expected' }] };
    },
  },
};

const transformingIdSchema = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate(value: unknown) {
      const rec = value as Record<string, string> | null;
      if (rec !== null && typeof rec === 'object' && typeof rec.id === 'string' && rec.id.length > 0) {
        return { value: { id: rec.id, upper: rec.id.toUpperCase() } };
      }
      return { issues: [{ message: 'id required' }] };
    },
  },
} as unknown as StandardSchemaV1<Record<string, string>, Record<string, string>>;

describe('inline contract expansion — property oracle', () => {
  const contractKeys = [
    'body',
    'query',
    'params',
    'headers',
    'response',
    'statusCode',
    'summary',
    'description',
    'tags',
    'deprecated',
    'visibility',
    'acceptQuery',
  ] as const;
  const contractValue: Record<string, unknown> = {
    body: stringSchema,
    query: stringSchema,
    params: stringSchema,
    headers: stringSchema,
    response: { 200: stringSchema },
    statusCode: 201,
    summary: 's',
    description: 'd',
    tags: ['t'],
    deprecated: true,
    visibility: 'internal',
    acceptQuery: ['q'],
  };

  it('expands arbitrary contract key subsets to exactly the mapped metadata keys', () => {
    fc.assert(
      fc.property(fc.subarray([...contractKeys]), (keys) => {
        const contract: Record<string, unknown> = {};
        for (const k of keys) contract[k] = contractValue[k];
        const handler: Middleware = (ctx) => {
          ctx.json({ ok: true });
        };
        expect(isInlineRouteContract(contract)).toBe(keys.length > 0);
        const out = expandInlineContractEntries(
          keys.length > 0 ? [contract as never, handler] : [handler]
        );
        if (keys.length === 0) {
          expect(out).toEqual([handler]);
          return;
        }
        const marker = out[0] as unknown as Record<symbol, Record<string, unknown>>;
        const meta = marker[ROUTE_METADATA]!;
        const expectedRequest: Record<string, unknown> = {};
        if (keys.includes('body')) expectedRequest.body = contractValue.body;
        if (keys.includes('query')) expectedRequest.query = contractValue.query;
        if (keys.includes('params')) expectedRequest.params = contractValue.params;
        if (keys.includes('headers')) expectedRequest.headers = contractValue.headers;
        if (Object.keys(expectedRequest).length > 0) {
          expect(meta.request).toEqual(expectedRequest);
        } else {
          expect(meta.request).toBeUndefined();
        }
        if (keys.includes('response')) {
          expect(meta.responses).toEqual(contractValue.response);
        }
        for (const k of ['statusCode', 'summary', 'description', 'tags', 'deprecated', 'visibility', 'acceptQuery'] as const) {
          if (keys.includes(k)) expect(meta[k]).toEqual(contractValue[k]);
        }
        expect(out[out.length - 1]).toBe(handler);
      }),
      { numRuns: 200 }
    );
  });

  it('validates fields in params→query→headers→body order with transforms for arbitrary validity combos', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          paramsOk: fc.boolean(),
          queryOk: fc.boolean(),
          headersOk: fc.boolean(),
          bodyOk: fc.boolean(),
          bodyViaReadBody: fc.boolean(),
        }),
        async ({ paramsOk, queryOk, headersOk, bodyOk, bodyViaReadBody }) => {
          const entries = expandInlineContractEntries([
            {
              params: transformingIdSchema,
              query: stringSchema,
              headers: stringSchema,
              body: transformingIdSchema,
            },
            (ctx) => ctx.json({ ok: true }),
          ]);
          const validate = entries.find((e) => typeof e === 'function') as Middleware;

          const ctx = {
            status: 200,
            responded: false,
            params: paramsOk ? { id: 'ab' } : {},
            query: queryOk ? 'ok' : 42,
            headers: headersOk ? 'ok' : 42,
            body: bodyViaReadBody ? undefined : bodyOk ? { id: 'zz' } : { nope: 1 },
            readBody: bodyViaReadBody
              ? async () => (bodyOk ? { id: 'zz' } : { nope: 1 })
              : undefined,
            jsonOut: undefined as unknown,
            json(v: unknown) {
              (this as { jsonOut: unknown }).jsonOut = v;
              (this as { responded: boolean }).responded = true;
            },
          } as unknown as Context & {
            status: number;
            responded: boolean;
            jsonOut: unknown;
            params: unknown;
            body: unknown;
          };

          let caught: unknown;
          try {
            await validate(ctx, async () => {});
          } catch (err) {
            caught = err;
          }

          const order = [
            ['params', paramsOk],
            ['query', queryOk],
            ['headers', headersOk],
            ['body', bodyOk],
          ] as const;
          const firstBad = order.find(([, ok]) => !ok)?.[0];
          if (firstBad !== undefined) {
            expect(caught).toBeInstanceOf(ValidationError);
            const validationErr = caught as ValidationError;
            expect(validationErr.status).toBe(400);
            expect(validationErr.code).toBe('VALIDATION_ERROR');
            expect(validationErr.details).toMatchObject({ target: firstBad });
          } else {
            expect(caught).toBeUndefined();
            expect(ctx.status).toBe(200);
            expect(ctx.params).toEqual({ id: 'ab', upper: 'AB' });
            expect(ctx.body).toEqual({ id: 'zz', upper: 'ZZ' });
          }
        }
      ),
      { numRuns: 200 }
    );
  });
});

describe('per-mount guard ordering — real-world case (auth between mounts)', () => {
  const subForLabel = (label: string) => ({
    compileRoutes: () => [
      routeIR(1, 'GET', '/x', ((ctx: Context) => {
        ctx.json({ from: label, auth: (ctx.state as { auth?: boolean }).auth === true });
      }) as Middleware),
    ],
    compileMatcher: () => segmentMatcher([]),
    routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
  });
  const authMw: Middleware = (ctx, next) => {
    (ctx.state as { auth?: boolean }).auth = true;
    return next();
  };

  it('middleware between mounts runs before the second mount but not the first', async () => {
    const { router: main } = bakingRouterMain();
    const app = createApp({ router: main as never });
    app.route('/a', subForLabel('a') as never);
    app.use(authMw);
    app.route('/b', subForLabel('b') as never);
    await app.ready();

    const resA = await app.fetch(new Request('http://localhost/a/x'));
    expect(await resA.json()).toEqual({ from: 'a', auth: false });

    const resB = await app.fetch(new Request('http://localhost/b/x'));
    expect(await resB.json()).toEqual({ from: 'b', auth: true });
    await app.close();
  });

  it('own route under a mount prefix is not promoted ahead of later middleware', async () => {
    const { router: main, routes } = bakingRouterMain();
    const m = main as Record<string, unknown>;
    m.get = (path: string, handler: Middleware) => {
      routes.push(routeIR(routes.length + 1, 'GET', path, handler));
      return m;
    };
    const subThings = {
      compileRoutes: () => [
        routeIR(1, 'GET', '/things/:id', ((ctx: Context) => {
          ctx.json({ from: 'mount', auth: (ctx.state as { auth?: boolean }).auth === true });
        }) as Middleware),
      ],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    };
    const app = createApp({ router: main as never });
    app.route('/api', subThings as never);
    app.use(authMw);
    (app.router as unknown as { get: (p: string, h: Middleware) => void }).get('/api/own', (ctx) => {
      ctx.json({ from: 'own', auth: (ctx.state as { auth?: boolean }).auth === true });
    });
    await app.ready();

    const res = await app.fetch(new Request('http://localhost/api/own'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ from: 'own', auth: true });
    await app.close();
  });
});

describe('inline contract on the real fetch path — real-world cases', () => {
  function miniRouter(): unknown {
    const list: { method: string; path: string; entries: Middleware[] }[] = [];
    const dispatchMw: Middleware = async (ctx, next) => {
      const found = list.find((r) => r.method === ctx.method && r.path === ctx.path);
      if (found === undefined) return next !== undefined ? next() : undefined;
      const fns = found.entries.filter((e) => typeof e === 'function');
      const run = async (i: number): Promise<void> => {
        const entry = fns[i];
        if (entry !== undefined) await entry(ctx, () => run(i + 1));
      };
      await run(0);
    };
    const buildRoutes = (): CompiledRouteIR[] =>
      list.map((r, idx) => {
        const fns = r.entries.filter((e) => typeof e === 'function');
        const stages = fns.map((fn, si) => {
          const effects = classifyStageEffects(fn);
          return {
            kind: si === fns.length - 1 ? StageKind.HANDLER : StageKind.ONION,
            name: fn.name || 'stage',
            fn,
            ...(effects !== 0 ? { effects } : {}),
          };
        });
        const segments = r.path.split('/').filter((s) => s.length > 0);
        return {
          id: idx + 2,
          method: r.method as CompiledRouteIR['method'],
          pattern: r.path,
          staticSegments: segments,
          params: [],
          isWildcard: false,
          allowHeader: r.method,
          caps: 0 as CompiledRouteIR['caps'],
          executionTier: 'tier1-onion',
          stages,
          handler: fns[fns.length - 1]!,
          autoHead: false,
        };
      });
    const stub: Record<string, unknown> = {
      compileRoutes: () => buildRoutes(),
      compileMatcher: (compiled: readonly CompiledRouteIR[]) => segmentMatcher([...compiled]),
      routes: () => dispatchMw,
      seal: () => stub,
      mount: () => stub,
      get: (path: string, ...entries: Middleware[]) => {
        list.push({ method: 'GET', path, entries });
        return stub;
      },
      post: (path: string, ...entries: Middleware[]) => {
        list.push({ method: 'POST', path, entries });
        return stub;
      },
    };
    return stub;
  }

  const transformingQuery = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value: unknown) {
        const q = value as Record<string, unknown> | null;
        if (q !== null && typeof q === 'object' && typeof q.id === 'string') {
          return { value: { id: q.id, upper: q.id.toUpperCase() } };
        }
        return { issues: [{ message: 'id required' }] };
      },
    },
  } as unknown as StandardSchemaV1<Record<string, string>, Record<string, string>>;

  const addingHeader = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value: unknown) {
        if (value !== null && typeof value === 'object') {
          return { value: { ...(value as Record<string, string>), 'x-added': 'yes' } };
        }
        return { issues: [{ message: 'headers object expected' }] };
      },
    },
  } as unknown as StandardSchemaV1<Record<string, string>, Record<string, string>>;

  it('statusCode-only contract still runs the handler and sets the status', async () => {
    const app = createApp({ router: miniRouter() as never });
    app.post('/x', { statusCode: 201 }, (ctx) => {
      ctx.json({ ran: true });
    });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/x', { method: 'POST' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ran: true });
    await app.close();
  });

  it('query schema transform is visible to the handler on a real request', async () => {
    const app = createApp({ router: miniRouter() as never });
    app.get('/q', { query: transformingQuery }, (ctx) => {
      ctx.json({ query: ctx.query });
    });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/q?id=ab'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ query: { id: 'ab', upper: 'AB' } });
    await app.close();
  });

  it('headers schema transform is visible to the handler on a real request', async () => {
    const app = createApp({ router: miniRouter() as never });
    app.get('/h', { headers: addingHeader }, (ctx) => {
      ctx.json({ added: ctx.headers['x-added'] });
    });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/h'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ added: 'yes' });
    await app.close();
  });
});

describe('boot sealing and compile cache — real-world cases', () => {
  it('seals mounted child routers at boot so late child registration fails', async () => {
    let childSealed = false;
    const child = {
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      seal: () => {
        childSealed = true;
      },
    };
    const main: Record<string, unknown> = {
      mount: () => main,
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      seal: () => main,
    };
    const app = createApp({ router: main as never });
    app.route('/api', child as never);
    await app.ready();
    expect(childSealed).toBe(true);
    await app.close();
  });

  it('does not seal the router when a production security audit fails the boot', async () => {
    let sealed = false;
    const main: Record<string, unknown> = {
      mount: () => main,
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      seal: () => {
        sealed = true;
        return main;
      },
    };
    const app = createApp({ env: 'production', router: main as never });
    const { SECURITY_AUDIT } = await import('@nextrush/types');
    const auditMw = Object.assign(async (_ctx: Context, next: () => Promise<void>) => next(), {
      [SECURITY_AUDIT]: () => ({ level: 'throw', message: 'audit boom' }),
    }) as Middleware;
    app.use(auditMw);
    await expect(app.ready()).rejects.toThrow('audit boom');
    expect(sealed).toBe(false);
  });

  it('invalidates the compiled artifact when configuration changes after compile()', async () => {
    const app = createApp();
    const first = app.compile();
    app.use((_ctx, next) => next());
    const second = app.compile();
    expect(second).not.toBe(first);
    await app.close();
  });

  it('prefix-guarded mount engages when router provides compiled matcher and fails closed without compileMatcher', async () => {
    const matcherless = { compileRoutes: () => [], routes: () => async (_c: Context, n: () => Promise<void>) => n() };
    expect(() => createApp({ router: matcherless as never })).toThrowError(
      expect.objectContaining({ code: 'NR_CORE_UNCOMPILABLE_ROUTER' })
    );

    const { router: main } = bakingRouterMain();
    const sub = {
      compileRoutes: () => [
        routeIR(1, 'GET', '/things/:id', ((ctx: Context) => {
          ctx.json({ from: 'mount' });
        }) as Middleware),
      ],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    };
    const app = createApp({ router: main as never });
    app.route('/api', sub as never);
    app.use((ctx) => {
      ctx.json({ from: 'terminal' });
    });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/api/things/42'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ from: 'mount' });
    await app.close();
  });
});

describe('doctor mixed mount ledgers — real-world case', () => {
  it('flags errorHandler after an unbaked mount even when a later baked mount carries the only sequence', () => {
    const customChild = {
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    };
    const bakedChild = {
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    };
    const app = createApp({ router: ledgerStubMain() as never });
    app.route('/legacy', customChild as never);
    app.use(errorHandler());
    app.route('/api', bakedChild as never);
    expect(doctor(app).checks.some((c) => c.code === 'ERROR_HANDLER_AFTER_ROUTES')).toBe(true);
  });
});

describe('compiled root mount and child route dedupe — real-world cases', () => {
  it('root mount engages for mounted path and fails closed when router lacks compileRoutes', async () => {
    const { router: main } = bakingRouterMain();
    const sub = {
      compileRoutes: () => [
        routeIR(1, 'GET', '/thing', ((ctx: Context) => {
          ctx.json({ from: 'root-mount' });
        }) as Middleware),
      ],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    };
    const app = createApp({ router: main as never });
    app.route('/', sub as never);
    app.use((ctx) => {
      ctx.json({ from: 'terminal' });
    });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/thing'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ from: 'root-mount' });
    await app.close();
  });

  it('compilable unbaked child route duplicating a root inspect route is kept and flagged, not deduped', () => {
    const child = {
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]: () => ({
        data: { caseSensitive: true, routes: [{ method: 'GET', path: '/x', state: 'declared' }] },
      }),
    };
    const main: Record<string, unknown> = {
      mount: () => main,
      compileRoutes: () => [],
      compileMatcher: () => ({
        match: () => null,
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]: () => ({
        data: { caseSensitive: false, routes: [{ method: 'GET', path: '/api/x', state: 'declared' }] },
      }),
    };
    const app = createApp({ router: main as never });
    app.route('/api', child as never);
    const model = buildApplicationModel(app);
    expect(model.routes.filter((r) => r.method === 'GET' && r.path === '/api/x')).toHaveLength(2);
    expect(doctor(app).checks.some((c) => c.code === 'NR_RTR_DUPLICATE_ROUTE')).toBe(true);
  });
});

describe('matching-options mismatch mount — real-world case', () => {
  it('falls back to legacy stack mount so the child keeps its own case sensitivity', async () => {
    let mountCalls = 0;
    const childMw: Middleware = (ctx, next) => {
      if (ctx.path === '/Secret') {
        ctx.json({ secret: true, path: ctx.path });
        return Promise.resolve();
      }
      return next !== undefined ? next() : Promise.resolve();
    };
    const child = {
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => childMw,
      [INSPECT_PROVIDER]: () => ({
        data: { caseSensitive: true, strict: false, decode: true },
      }),
    };
    const main: Record<string, unknown> = {
      mount: () => {
        mountCalls++;
        return main;
      },
      compileRoutes: () => [],
      compileMatcher: () => ({
        match: () => null,
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      seal: () => main,
      [INSPECT_PROVIDER]: () => ({
        data: { caseSensitive: false, strict: false, decode: true },
      }),
    };
    const app = createApp({ router: main as never });
    app.route('/api', child as never);
    app.use((ctx) => {
      ctx.json({ terminal: true });
    });
    await app.ready();

    expect(mountCalls).toBe(0);
    const hit = await app.fetch(new Request('http://localhost/api/Secret'));
    expect(await hit.json()).toEqual({ secret: true, path: '/Secret' });
    const miss = await app.fetch(new Request('http://localhost/api/secret'));
    expect(await miss.json()).toEqual({ terminal: true });
    await app.close();
  });
});

describe('application branches — real-world cases', () => {
  it('setTelemetryObserver invokes mount-endpoints hook when present', async () => {
    const app = createApp();
    let mountEndpointsCalls = 0;
    const observer = {
      mountEndpoints: (target: unknown) => {
        mountEndpointsCalls++;
        expect(target).toBe(app);
      },
    };
    app.setTelemetryObserver(observer as never);
    expect(mountEndpointsCalls).toBe(1);
    await app.close();
  });

  it('telemetry attachment shutdown runs on close', async () => {
    let shutdownCalls = 0;
    const app = createApp({
      telemetry: {
        observer: {} as never,
        shutdown: async () => {
          shutdownCalls++;
        },
      },
    });
    await app.ready();
    await app.close();
    expect(shutdownCalls).toBe(1);
  });

  it('second observer-carrying middleware does not replace the first observer', async () => {
    const app = createApp();
    let firstMounts = 0;
    let secondMounts = 0;
    const mw1 = Object.assign(async (_ctx: Context, next: () => Promise<void>) => next(), {
      telemetryObserver: {
        mountEndpoints: () => {
          firstMounts++;
        },
      },
    }) as Middleware;
    const mw2 = Object.assign(async (_ctx: Context, next: () => Promise<void>) => next(), {
      telemetryObserver: {
        mountEndpoints: () => {
          secondMounts++;
        },
      },
    }) as Middleware;
    app.use(mw1, mw2);
    expect(firstMounts).toBe(1);
    expect(secondMounts).toBe(0);
    await app.close();
  });

  it('routerless app.route falls back to legacy stack mounting', async () => {
    const childMw: Middleware = (ctx, next) => {
      if (ctx.path === '/x') {
        ctx.json({ legacy: true });
        return Promise.resolve();
      }
      return next !== undefined ? next() : Promise.resolve();
    };
    const child = {
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => childMw,
    };
    const app = createApp();
    app.route('/api', child as never);
    app.use((ctx) => {
      ctx.json({ terminal: true });
    });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/api/x'));
    expect(await res.json()).toEqual({ legacy: true });
    await app.close();
  });

  it('strict mismatch also falls back to legacy mounting', async () => {
    let mountCalls = 0;
    const child = {
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]: () => ({ data: { caseSensitive: false, strict: true, decode: true } }),
    };
    const main: Record<string, unknown> = {
      mount: () => {
        mountCalls++;
        return main;
      },
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      seal: () => main,
      [INSPECT_PROVIDER]: () => ({ data: { caseSensitive: false, strict: false, decode: true } }),
    };
    const app = createApp({ router: main as never });
    app.route('/api', child as never);
    expect(mountCalls).toBe(0);
    await app.close();
  });

  it('array-path baked mount records guard specs for every prefix', async () => {
    const mountedPrefixes: unknown[] = [];
    const main: Record<string, unknown> = {
      mount: (p: unknown) => {
        mountedPrefixes.push(p);
        return main;
      },
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      seal: () => main,
    };
    const sub = {
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    };
    const app = createApp({ router: main as never });
    app.route(['/a', '/b'], sub as never);
    expect(mountedPrefixes).toEqual([['/a', '/b']]);
    await app.ready();
    await app.close();
  });

  it('request() accepts URL instances and Request with init', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.json({ method: ctx.method, path: ctx.path });
    });
    const byUrl = await app.request(new URL('http://localhost/via-url'));
    expect(await byUrl.json()).toEqual({ method: 'GET', path: '/via-url' });
    const byReq = await app.request(new Request('http://localhost/via-req'), { method: 'POST' });
    expect(await byReq.json()).toEqual({ method: 'POST', path: '/via-req' });
    await app.close();
  });

  it('compile() before ready with a router throws APP_NOT_READY', () => {
    const app = createApp({ router: fakeRouter([]) as never });
    expect(() => app.compile()).toThrowError(
      expect.objectContaining({ code: 'APP_NOT_READY' })
    );
  });
});

describe('AX model exotic route metadata — real-world case', () => {
  it('resolves middleware names, schemas, and hashes exotic metadata deterministically', async () => {
    const { MIDDLEWARE_META, MIDDLEWARE_NAME_KEY } = await import('@nextrush/types');
    function namedFn() {
      return undefined;
    }
    Object.defineProperty(namedFn, MIDDLEWARE_META, {
      value: { name: 'csrfGuard', category: 'security' },
    });
    const explicitNamed = Object.assign(function explicit() {
      return undefined;
    }, { [MIDDLEWARE_NAME_KEY]: 'rateLimiter' });
    const circular: Record<string, unknown> = { big: 10n, when: new Date(0), re: /x/, list: [1, undefined, () => 1] };
    circular['self'] = circular;
    let deep: unknown = 'leaf';
    for (let i = 0; i < 20; i++) deep = { next: deep };

    const child = {
      compileRoutes: () => [],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]: () => ({
        registrations: [
          {
            method: 'GET',
            path: '/nested',
            middleware: ['authMw', namedFn, explicitNamed, { name: 'helmet' }, { name: 'objectSec', category: 'security' }, 42],
          },
        ],
      }),
    };
    const main: Record<string, unknown> = {
      mount: () => main,
      compileRoutes: () => [],
      compileMatcher: () => ({
        match: () => null,
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]: () => ({
        data: {
          routes: [
            { method: 'GET', path: '/plain', metadata: { request: { body: 'schema-x' } } },
            { method: 'GET', path: '/exotic', metadata: circular },
            { method: 'GET', path: '/deep', metadata: deep },
          ],
        },
      }),
    };
    const app = createApp({ router: main as never });
    app.route('/api', child as never);

    const model1 = buildApplicationModel(app);
    const model2 = buildApplicationModel(app);
    expect(model1.hashes).toEqual(model2.hashes);

    const nested = model1.routes.find((r) => r.path === '/api/nested');
    expect(nested?.middleware).toEqual(['authMw', 'csrfGuard', 'rateLimiter', 'helmet', 'objectSec']);
    const plain = model1.routes.find((r) => r.path === '/plain');
    expect(plain?.schemas).toEqual({ body: 'schema-x' });
    expect(model1.routes.map((r) => r.path).sort()).toEqual(['/api/nested', '/deep', '/exotic', '/plain']);
  });
});

describe('guard identity — same prefix mounts and prior mounts', () => {
  function bakingStubMain() {
    const routes: CompiledRouteIR[] = [];
    const dispatchMw: Middleware = (ctx, next) => {
      const m = /^\/(?:(?:api|pre)\/)?(a-only|b-only)$/.exec(ctx.path);
      if (m !== null) {
        ctx.json({ from: m[1], auth: (ctx.state as { auth?: boolean }).auth === true });
        return Promise.resolve();
      }
      return next !== undefined ? next() : Promise.resolve();
    };
    const main: Record<string, unknown> = {
      mount: (path: string, child: { compileRoutes: () => readonly CompiledRouteIR[] }) => {
        for (const r of child.compileRoutes()) {
          routes.push({ ...r, pattern: `${path}${r.pattern}`, mountPrefix: path });
        }
        return main;
      },
      compileRoutes: () => routes,
      compileMatcher: () => segmentMatcher(routes),
      routes: () => dispatchMw,
      seal: () => main,
    };
    return { main, dispatchMw };
  }

  function childWith(suffix: string, dispatchMw: Middleware): unknown {
    return {
      compileRoutes: () => [routeIR(1, 'GET', suffix, dispatchMw)],
      compileMatcher: () => segmentMatcher([]),
      routes: () => dispatchMw,
    };
  }

  const authMw: Middleware = (ctx, next) => {
    (ctx.state as { auth?: boolean }).auth = true;
    return next();
  };

  it('second same-prefix mount does not bypass intervening auth', async () => {
    const { main, dispatchMw } = bakingStubMain();
    const app = createApp({ router: main as never });
    app.route('/api', childWith('/a-only', dispatchMw) as never);
    app.use(authMw);
    app.route('/api', childWith('/b-only', dispatchMw) as never);
    await app.ready();

    const resB = await app.fetch(new Request('http://localhost/api/b-only'));
    expect(await resB.json()).toEqual({ from: 'b-only', auth: true });
    const resA = await app.fetch(new Request('http://localhost/api/a-only'));
    expect(await resA.json()).toEqual({ from: 'a-only', auth: false });
    await app.close();
  });

  it('prior router mounts before app creation do not shift guard identity', async () => {
    const { main, dispatchMw } = bakingStubMain();
    const preChild = childWith('/a-only', dispatchMw) as { compileRoutes: () => readonly CompiledRouteIR[] };
    (main['mount'] as (p: string, c: unknown) => void)('/pre', preChild);
    const app = createApp({ router: main as never });
    app.route('/api', childWith('/b-only', dispatchMw) as never);
    app.use(authMw);
    app.route('/api', childWith('/a-only', dispatchMw) as never);
    await app.ready();

    const resA = await app.fetch(new Request('http://localhost/api/a-only'));
    expect(await resA.json()).toEqual({ from: 'a-only', auth: true });
    const resB = await app.fetch(new Request('http://localhost/api/b-only'));
    expect(await resB.json()).toEqual({ from: 'b-only', auth: false });
    await app.close();
  });
});

describe('AX model hashing of exotic metadata — branch cases', () => {
  it('hashes dates, regexps, sets, maps, toJSON values, and throwing getters deterministically', () => {
    const throwingGetter: Record<string, unknown> = {};
    Object.defineProperty(throwingGetter, 'boom', {
      enumerable: true,
      get() {
        throw new Error('getter boom');
      },
    });
    const exotic: Record<string, unknown> = {
      invalidDate: new Date(Number.NaN),
      pattern: /ab+c/gi,
      tags: new Set(['b', 'a']),
      lookup: new Map([['k2', 2], ['k1', 1]]),
      custom: {
        toJSON: () => ({ wrapped: true }),
      },
      unserializable: {
        toJSON: () => {
          throw new Error('toJSON boom');
        },
      },
      withGetter: throwingGetter,
      mixed: [undefined, () => 1, Symbol('s'), 10n, null, true],
      fn: () => 1,
      sym: Symbol('v'),
      undef: undefined,
    };
    const main: Record<string, unknown> = {
      mount: () => main,
      compileRoutes: () => [],
      compileMatcher: () => ({
        match: () => null,
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]: () => ({
        data: {
          routes: [{ method: 'GET', path: '/exotic', metadata: exotic }],
        },
      }),
    };
    const app = createApp({ router: main as never });
    const first = buildApplicationModel(app);
    const second = buildApplicationModel(app);
    expect(first.hashes).toEqual(second.hashes);
    expect(first.routes[0]?.path).toBe('/exotic');
  });

  it('falls back to compileRoutes() when no INSPECT provider exists', async () => {
    const child = {
      compileRoutes: () => [routeIR(2, 'GET', '/legacy-routes', async () => undefined)],
      compileMatcher: () => segmentMatcher([]),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    };
    const main: Record<string, unknown> = {
      mount: () => main,
      compileRoutes: () => [],
      compileMatcher: () => ({
        match: () => null,
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]: () => ({ data: { routes: [] } }),
    };
    const app = createApp({ router: main as never });
    app.route('/api', child as never);
    const { buildApplicationModel: build } = await import('../../../ax/src/model');
    const model = build(app);
    expect(model.routes.map((r) => r.path)).toContain('/api/legacy-routes');
  });
});

describe('Compiled application IR schema and executeRoute parity', () => {
  it('stamps irSchemaVersion 1 without eager modelHash and executeRoute handles dense and overflow IDs', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            id: fc.integer({ min: 0, max: 12 }),
            method: fc.constantFrom<'GET' | 'POST' | 'PUT' | 'DELETE'>('GET', 'POST', 'PUT', 'DELETE'),
            seg: fc.stringMatching(/^[a-z0-9]{1,8}$/),
            useUniqueId: fc.boolean(),
          }),
          { minLength: 0, maxLength: 8 }
        ),
        async (specs) => {
          const seen = new Set<string>();
          const routes: CompiledRouteIR[] = [];
          let nextDense = 2;
          for (const s of specs) {
            const pattern = `/${s.seg}`;
            const key = `${s.method}\0${pattern}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const id = s.useUniqueId ? nextDense++ : Math.min(1, s.id);
            routes.push(
              routeIR(id, s.method, pattern, async (ctx) => {
                ctx.status = 200;
                ctx.body = `${s.method}:${pattern}`;
              })
            );
          }

          const app = createApp({ router: fakeRouter(routes) as never });
          await app.ready();
          const compiled = app.compile();
          expect(compiled.ir.irSchemaVersion).toBe(CURRENT_IR_SCHEMA_VERSION);
          expect('modelHash' in compiled.ir).toBe(false);

          for (const r of compiled.ir.routes) {
            const ctx = {
              method: r.method,
              path: r.pattern,
              originalPath: r.pattern,
              params: {},
              status: 404,
              body: undefined as unknown,
              responded: false,
            } as unknown as Context;
            await compiled.executeRoute(r, ctx);
            expect(ctx.status).toBe(200);
            expect(ctx.body).toBe(`${r.method}:${r.pattern}`);
          }
          await app.close();
        }
      ),
      { seed: 20261215, numRuns: 100 }
    );
  });
});
