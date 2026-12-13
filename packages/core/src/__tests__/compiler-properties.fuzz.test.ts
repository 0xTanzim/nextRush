import { errorHandler } from '@nextrush/errors';
import {
  INSPECT_PROVIDER,
  ROUTE_METADATA,
  StageKind,
  type CompiledRouteIR,
  type Context,
  type Middleware,
  type StandardSchemaV1,
} from '@nextrush/types';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { doctor } from '../ax';
import { buildApplicationModel } from '../ax/model';
import {
  expandInlineContractEntries,
  isInlineRouteContract,
} from '../compiler/inline-contract';
import { compileStageExecutor } from '../compiler/stage-executor';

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

function guardStubMain(): unknown {
  const dispatchMw: Middleware = (ctx, next) => {
    const m = /^\/api\/things\/([^/]+)$/.exec(ctx.path);
    if (m !== null) {
      ctx.params = { id: m[1]! };
      ctx.json({ from: 'mount', id: m[1] });
      return Promise.resolve();
    }
    return next !== undefined ? next() : Promise.resolve();
  };
  const main: Record<string, unknown> = {
    mount: () => main,
    compileRoutes: () => [routeIR(1, 'GET', '/api/things/:id', dispatchMw, '/api')],
    compileMatcher: () => ({
      match: () => null,
      findAllowed: () => ({ allowed: [], allowHeader: '' }),
    }),
    routes: () => dispatchMw,
    seal: () => main,
  };
  return main;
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
          const sub = {
            compileRoutes: () => [],
            routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
          };
          const app = createApp({ router: guardStubMain() as never });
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
          }));
          const extras = extraWords.map((w) => ({
            method: 'GET',
            path: `/api/${w}`,
            state: 'declared' as const,
          }));
          const childRouter = {
            compileRoutes: () => [],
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
  const metadataKeyOf: Record<string, string> = {
    body: 'bodySchema',
    query: 'querySchema',
    params: 'paramsSchema',
    headers: 'headersSchema',
    response: 'responseSchemas',
    statusCode: 'statusCode',
    summary: 'summary',
    description: 'description',
    tags: 'tags',
    deprecated: 'deprecated',
    visibility: 'visibility',
    acceptQuery: 'acceptQuery',
  };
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
        expect(Object.keys(marker[ROUTE_METADATA] as object).sort()).toEqual(
          keys.map((k) => metadataKeyOf[k]!).sort()
        );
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

          await validate(ctx, async () => {});

          const order = [
            ['params', paramsOk],
            ['query', queryOk],
            ['headers', headersOk],
            ['body', bodyOk],
          ] as const;
          const firstBad = order.find(([, ok]) => !ok)?.[0];
          if (firstBad !== undefined) {
            expect(ctx.status).toBe(400);
            expect((ctx.jsonOut as { target: string }).target).toBe(firstBad);
          } else {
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
