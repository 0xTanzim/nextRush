import { NEXTRUSH_ERROR_BRAND } from '@nextrush/errors/structured';
import {
  CURRENT_IR_SCHEMA_VERSION,
  INSPECT_PROVIDER,
  StageKind,
} from '@nextrush/stage-meta';
import type {
  CompiledRouteIR,
  Context,
  HttpMethod,
  Middleware,
  RouteEntry,
  RouteMetadata,
  StandardSchemaV1,
} from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { createRouter, endpoint } from '@nextrush/router';
import { z } from 'zod';
import * as openapiApi from '../index.js';
import { extractPathParams, generateDocument, toOpenApiPath } from '../generate.js';

function makeRoute(def: {
  id?: number;
  method: HttpMethod;
  pattern: string;
  staticSegments?: readonly (string | null)[];
  params?: CompiledRouteIR['params'];
  isWildcard?: boolean;
  isAnyMethod?: boolean;
  acceptQuery?: readonly string[];
  metadata?: RouteMetadata;
}): CompiledRouteIR {
  const handler = () => undefined;
  return {
    id: def.id ?? 2,
    method: def.method,
    pattern: def.pattern,
    staticSegments: def.staticSegments ?? [],
    params: def.params ?? [],
    isWildcard: def.isWildcard ?? false,
    allowHeader: def.method,
    caps: 0,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
    handler,
    autoHead: false,
    ...(def.isAnyMethod !== undefined ? { isAnyMethod: def.isAnyMethod } : {}),
    ...(def.acceptQuery !== undefined ? { acceptQuery: def.acceptQuery } : {}),
    ...(def.metadata !== undefined ? { metadata: def.metadata } : {}),
  };
}

function makeFakeContext(path: string, method = 'GET', headers: Record<string, string> = {}) {
  const resHeaders: Record<string, string> = {};
  let status = 200;
  let body: unknown;
  let htmlBody: string | undefined;
  const ctx = {
    method,
    path,
    headers,
    state: {} as Record<string, unknown>,
    get status() {
      return status;
    },
    set status(code: number) {
      status = code;
    },
    get: (name: string) => headers[name.toLowerCase()],
    set: (name: string, value: string | number | string[]) => {
      resHeaders[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
    },
    send: (payload: unknown, overrideStatus?: number) => {
      if (overrideStatus !== undefined) status = overrideStatus;
      body = payload;
    },
    html: (markup: string, overrideStatus?: number) => {
      if (overrideStatus !== undefined) status = overrideStatus;
      htmlBody = markup;
    },
    get _resHeaders() {
      return resHeaders;
    },
    get _body() {
      return body;
    },
    get _htmlBody() {
      return htmlBody;
    },
  };
  return ctx;
}

describe('Constrained, wildcard, and optional OpenAPI path conversion', () => {
  it('strips parameter constraints, handles Unicode/$ param names, formats wildcards, and rejects optional :id? cleanly', () => {
    expect(toOpenApiPath('/users/:id<int>')).toBe('/users/{id}');
    expect(toOpenApiPath('/users/:id<uuid>/posts/:slug<slug>')).toBe('/users/{id}/posts/{slug}');
    expect(toOpenApiPath('/env/:stage<prod|staging>/:$tenant<alnum>')).toBe('/env/{stage}/{$tenant}');
    expect(toOpenApiPath('/files/*')).toBe('/files/{wildcard}');
    expect(extractPathParams('/users/:id<int>/files/*')).toEqual(['id', 'wildcard']);

    expect(() => toOpenApiPath('/users/:id?')).toThrow(
      expect.objectContaining({ code: 'NR_OPENAPI_INVALID_PATH' })
    );
  });

  it('derives JSON Schema types, formats, patterns, and enums from CompiledRouteIR ParamConstraintIR', async () => {
    const doc = await generateDocument(
      [
        makeRoute({
          method: 'GET',
          pattern: '/orders/:orderId<uuid>/items/:index<int>/slugs/:slug<slug>/alpha/:a<alpha>/alnum/:b<alnum>/env/:stage<prod|dev>',
          staticSegments: ['orders', null, 'items', null, 'slugs', null, 'alpha', null, 'alnum', null, 'env', null],
          params: [
            { name: 'orderId', segmentIndex: 1, constraint: { kind: 'uuid', raw: 'uuid' } },
            { name: 'index', segmentIndex: 3, constraint: { kind: 'int', raw: 'int' } },
            { name: 'slug', segmentIndex: 5, constraint: { kind: 'slug', raw: 'slug' } },
            { name: 'a', segmentIndex: 7, constraint: { kind: 'alpha', raw: 'alpha' } },
            { name: 'b', segmentIndex: 9, constraint: { kind: 'alnum', raw: 'alnum' } },
            { name: 'stage', segmentIndex: 11, constraint: { kind: 'enum', raw: 'prod|dev', values: ['prod', 'dev'] } },
          ],
        }),
        makeRoute({
          method: 'GET',
          pattern: '/assets/*',
          staticSegments: ['assets'],
          isWildcard: true,
        }),
      ],
      {}
    );

    const paths = doc.paths as Record<string, Record<string, any>>;
    const orderKey = '/orders/{orderId}/items/{index}/slugs/{slug}/alpha/{a}/alnum/{b}/env/{stage}';
    expect(paths[orderKey]).toBeDefined();
    const orderParams = paths[orderKey]!.get.parameters as any[];
    expect(orderParams.find((p) => p.name === 'orderId')?.schema).toEqual({ type: 'string', format: 'uuid' });
    expect(orderParams.find((p) => p.name === 'index')?.schema).toEqual({ type: 'integer', minimum: 0 });
    expect(orderParams.find((p) => p.name === 'slug')?.schema).toEqual({ type: 'string', pattern: '^[a-z0-9-]+$' });
    expect(orderParams.find((p) => p.name === 'a')?.schema).toEqual({ type: 'string', pattern: '^[A-Za-z]+$' });
    expect(orderParams.find((p) => p.name === 'b')?.schema).toEqual({ type: 'string', pattern: '^[A-Za-z0-9]+$' });
    expect(orderParams.find((p) => p.name === 'stage')?.schema).toEqual({ type: 'string', enum: ['prod', 'dev'] });

    expect(paths['/assets/{wildcard}']?.get.parameters).toEqual([
      expect.objectContaining({
        name: 'wildcard',
        in: 'path',
        required: true,
        schema: { type: 'string' },
      }),
    ]);
  });

  it('merges sibling constrained routes targeting the same OpenAPI path template via oneOf instead of overwriting', async () => {
    const doc = await generateDocument(
      [
        makeRoute({
          id: 2,
          method: 'GET',
          pattern: '/users/:id<int>',
          staticSegments: ['users', null],
          params: [{ name: 'id', segmentIndex: 1, constraint: { kind: 'int', raw: 'int' } }],
          metadata: { summary: 'Get by numeric id' },
        }),
        makeRoute({
          id: 3,
          method: 'GET',
          pattern: '/users/:id<uuid>',
          staticSegments: ['users', null],
          params: [{ name: 'id', segmentIndex: 1, constraint: { kind: 'uuid', raw: 'uuid' } }],
          metadata: { summary: 'Get by uuid' },
        }),
      ],
      {}
    );

    const op = (doc.paths as any)['/users/{id}'].get;
    const idParam = op.parameters.find((p: any) => p.name === 'id');
    expect(idParam.schema.oneOf).toEqual([
      { type: 'integer', minimum: 0 },
      { type: 'string', format: 'uuid' },
    ]);
    expect(op.summary).toContain('Get by numeric id');
    expect(op.summary).toContain('Get by uuid');
  });
});

describe('Schema deduplication, StandardSchema jsonSchema fast-path, and error diagnostics', () => {
  it('deduplicates repeated schemas into components.schemas with $ref, strips nested $schema, and reports schema errors', async () => {
    const User = z.object({ id: z.string(), email: z.email() });
    const customNativeSchema: StandardSchemaV1 = {
      '~standard': {
        version: 1,
        vendor: 'custom-native',
        validate: (v: unknown) => ({ value: v }),
        jsonSchema: {
          input: () => ({ $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties: { ok: { type: 'boolean' } } }),
          output: () => ({ type: 'object', properties: { ok: { type: 'boolean' } } }),
        },
      } as any,
    };
    const brokenSchema: StandardSchemaV1 = {
      '~standard': {
        version: 1,
        vendor: 'unknown-broken',
        validate: (v) => ({ value: v }),
      },
    };
    const onSchemaError = vi.fn();

    const doc = await generateDocument(
      [
        makeRoute({
          id: 2,
          method: 'GET',
          pattern: '/users',
          metadata: { responses: { 200: User } },
        }),
        makeRoute({
          id: 3,
          method: 'POST',
          pattern: '/users',
          metadata: {
            request: { body: User },
            responses: { 201: User, 422: brokenSchema },
          },
        }),
      ],
      {
        toJsonSchema: (s) => {
          if (s === brokenSchema) throw new Error('cannot convert');
          if (s === User) {
            return {
              $schema: 'https://json-schema.org/draft/2020-12/schema',
              type: 'object',
              properties: { id: { type: 'string' }, email: { type: 'string' } },
              required: ['id', 'email'],
            };
          }
          return {};
        },
        onSchemaError,
      }
    );

    const components = doc.components as { schemas?: Record<string, any> } | undefined;
    expect(components?.schemas).toBeDefined();
    const schemaNames = Object.keys(components!.schemas!);
    expect(schemaNames.length).toBeGreaterThanOrEqual(1);
    const firstSchemaDef = components!.schemas![schemaNames[0]!]!;
    expect('$schema' in firstSchemaDef).toBe(false);

    const getUserSchema = (doc.paths as any)['/users'].get.responses['200'].content['application/json'].schema;
    const postReqSchema = (doc.paths as any)['/users'].post.requestBody.content['application/json'].schema;
    expect(getUserSchema.$ref).toMatch(/^#\/components\/schemas\//);
    expect(postReqSchema.$ref).toBe(getUserSchema.$ref);

    const nativeDoc = await generateDocument(
      [makeRoute({ id: 4, method: 'POST', pattern: '/native', metadata: { responses: { 202: customNativeSchema } } })],
      {}
    );
    const nativeRespSchema = (nativeDoc.paths as any)['/native'].post.responses['202'].content['application/json'].schema;
    expect(nativeRespSchema).toEqual({ type: 'object', properties: { ok: { type: 'boolean' } } });

    expect(onSchemaError).toHaveBeenCalledTimes(1);
  });

  it('produces unique deterministic operationId and sorted paths regardless of input route ordering', async () => {
    const routesA = [
      makeRoute({ id: 2, method: 'GET', pattern: '/files' }),
      makeRoute({ id: 3, method: 'GET', pattern: '/files/*', isWildcard: true }),
      makeRoute({ id: 4, method: 'GET', pattern: '/users/:id' }),
      makeRoute({ id: 5, method: 'GET', pattern: '/users/id' }),
      makeRoute({ id: 6, method: 'GET', pattern: '/user-a' }),
      makeRoute({ id: 7, method: 'GET', pattern: '/user/a' }),
    ];
    const routesB = [...routesA].reverse();

    const docA = await generateDocument(routesA, {});
    const docB = await generateDocument(routesB, {});

    expect(Object.keys(docA.paths as object)).toEqual(Object.keys(docB.paths as object));
    expect(Object.keys(docA.paths as object)).toEqual([...Object.keys(docA.paths as object)].sort());

    const ids: string[] = [];
    for (const item of Object.values(docA.paths as Record<string, Record<string, any>>)) {
      for (const op of Object.values(item)) {
        ids.push(op.operationId);
      }
    }
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('HTTP QUERY 3.2.0, securitySchemes, and zero-overhead mountOpenApi({ app })', () => {
  it('supports QUERY on router.all() with non-JSON media types, Accept-Query 415 envelope, 204 body omission, and securitySchemes', async () => {
    const doc = await generateDocument(
      [
        makeRoute({
          id: 2,
          method: 'GET',
          pattern: '/search',
          isAnyMethod: true,
          acceptQuery: ['application/sql', 'application/json'],
          metadata: {
            security: [{ bearerAuth: [] }],
            responses: { 204: z.any() },
          },
        }),
      ],
      {
        defaultErrorResponses: true,
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
        servers: [{ url: 'https://api.example.com' }],
      }
    );

    expect(doc.openapi).toBe('3.2.0');
    expect((doc as any).servers).toEqual([{ url: 'https://api.example.com' }]);
    expect((doc.components as any).securitySchemes.bearerAuth.scheme).toBe('bearer');

    const queryOp = (doc.paths as any)['/search'].query;
    expect(queryOp).toBeDefined();
    expect(queryOp.security).toEqual([{ bearerAuth: [] }]);
    expect(queryOp.requestBody.content['application/sql'].schema).toEqual({ type: 'string' });
    expect(queryOp.requestBody.content['application/json'].schema).toEqual({ type: 'object' });
    expect(queryOp.responses['204'].content).toBeUndefined();
    expect(queryOp.responses['415'].headers['Accept-Query']).toBeDefined();
    expect(queryOp.responses['415'].content['application/json'].schema.$ref).toBe('#/components/schemas/NextRushErrorEnvelope');
    expect((doc.components as any).schemas.NextRushErrorEnvelope.properties.code).toBeDefined();
  });

  it('mountOpenApi({ app }) registers internal routes across baked and unbaked mounts with ETag/304, Scalar/CSP nonce, and zero overhead when disabled', async () => {
    const mountOpenApi = (openapiApi as { mountOpenApi?: (app: unknown, opts: unknown) => void }).mountOpenApi;
    expect(typeof mountOpenApi).toBe('function');

    const registeredRoutes: { method: string; path: string; entries: RouteEntry[] }[] = [];
    const bakedRoute = makeRoute({ id: 2, method: 'GET', pattern: '/baked/items/:id<int>', params: [{ name: 'id', segmentIndex: 2, constraint: { kind: 'int', raw: 'int' } }] });
    const unbakedChildRoute = makeRoute({ id: 3, method: 'POST', pattern: '/Ping' });

    const fakeApp = {
      get: (path: string, ...entries: RouteEntry[]) => {
        registeredRoutes.push({ method: 'GET', path, entries });
        return fakeApp;
      },
      compile: () => ({
        ir: {
          irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
          routes: [bakedRoute],
          fallbackStages: [],
          hasTelemetry: false,
          isProduction: false,
          strict: false,
          caseSensitive: false,
        },
      }),
      [INSPECT_PROVIDER]: () => ({
        mounts: [
          {
            prefix: '/unbaked',
            baked: false,
            router: { compileRoutes: () => [unbakedChildRoute] },
          },
        ],
      }),
    };

    const disabledRoutes: unknown[] = [];
    mountOpenApi!(
      {
        get: (...args: unknown[]) => disabledRoutes.push(args),
        compile: fakeApp.compile,
      },
      { app: fakeApp, enabled: false }
    );
    expect(disabledRoutes).toHaveLength(0);

    mountOpenApi!(fakeApp, {
      app: fakeApp,
      ui: 'scalar',
      assetsBaseUrl: '/assets/docs',
      getNonce: (ctx: Context) => (ctx.state as { cspNonce?: string }).cspNonce ?? '',
      info: { title: 'Test App <v5>', version: '5.0.0' },
    });

    expect(registeredRoutes.map((r) => r.path)).toEqual(['/openapi.json', '/docs']);

    const specHandler = registeredRoutes[0]!.entries[registeredRoutes[0]!.entries.length - 1] as Middleware;
    const specCtx = makeFakeContext('/openapi.json');
    await specHandler(specCtx as unknown as Context, async () => {});
    expect(specCtx.status).toBe(200);
    expect(specCtx._resHeaders['etag']).toBeDefined();
    const specJson = JSON.parse(String(specCtx._body));
    expect(specJson.paths['/baked/items/{id}']?.get).toBeDefined();
    expect(specJson.paths['/unbaked/Ping']?.post).toBeDefined();

    const cachedCtx = makeFakeContext('/openapi.json', 'GET', { 'if-none-match': specCtx._resHeaders['etag']! });
    await specHandler(cachedCtx as unknown as Context, async () => {});
    expect(cachedCtx.status).toBe(304);

    const docsHandler = registeredRoutes[1]!.entries[registeredRoutes[1]!.entries.length - 1] as Middleware;
    const docsCtx = makeFakeContext('/docs');
    docsCtx.state.cspNonce = 'nonce-xyz-123';
    await docsHandler(docsCtx as unknown as Context, async () => {});
    expect(docsCtx._htmlBody).toContain('nonce="nonce-xyz-123"');
    expect(docsCtx._htmlBody).toContain('/assets/docs/');
    expect(docsCtx._htmlBody).not.toContain('unpkg.com');
    expect(docsCtx._htmlBody).not.toContain('cdn.jsdelivr.net');
  });

  it('uses NEXTRUSH_ERROR_BRAND on OpenApiConfigError', async () => {
    try {
      await generateDocument([], { openapiVersion: '2.0' as any });
      expect.unreachable('should throw');
    } catch (err: unknown) {
      expect((err as Record<symbol, unknown>)[NEXTRUSH_ERROR_BRAND]).toBe(true);
    }
  });

  it('guards against cyclic schemas, prototype keys in stripNestedDollarSchema/SchemaRegistry, and prototype path params', async () => {
    const cyclicObj: Record<string, unknown> = { type: 'object', $schema: 'https://example.com/s' };
    Object.defineProperty(cyclicObj, '__proto__', {
      value: { polluted: true },
      enumerable: true,
      configurable: true,
    });
    cyclicObj.self = cyclicObj;

    const protoTitled = { '~standard': { version: 1, vendor: 'custom' } } as StandardSchemaV1;
    const paramSchema = { '~standard': { version: 1, vendor: 'custom' } } as StandardSchemaV1;

    const doc = await generateDocument(
      [
        makeRoute({
          method: 'POST',
          pattern: '/a/:toString',
          metadata: {
            request: {
              body: cyclicObj as unknown as StandardSchemaV1,
              params: paramSchema,
            },
            responses: { 200: protoTitled, 201: protoTitled },
          },
        }),
      ],
      {
        toJsonSchema: (s) => {
          if ((s as unknown) === cyclicObj) return cyclicObj;
          if (s === paramSchema) return { type: 'object', properties: { name: { type: 'string' } } };
          return { title: '__proto__', type: 'object', properties: { ok: { type: 'boolean' } } };
        },
      }
    );

    const paths = doc.paths as Record<string, Record<string, any>>;
    const components = doc.components as { schemas?: Record<string, any> } | undefined;
    const op = paths['/a/{toString}']?.post;
    expect(op).toBeDefined();
    expect(op?.parameters?.[0]?.schema).toEqual({ type: 'string' });
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(components?.schemas ?? {}, '__proto__')).toBe(false);
    const bodySchema = op?.requestBody?.content?.['application/json']?.schema as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(bodySchema, '__proto__')).toBe(false);
  });

  it('preserves shared DAG sub-schemas across properties and preserves endpoint() OpenAPI metadata through router.compileRoutes()', async () => {
    const sharedCity = { type: 'string', minLength: 2 };
    const dagSchema = { '~standard': { version: 1, vendor: 'custom' } } as StandardSchemaV1;

    const router = createRouter();
    router.post(
      '/orders',
      endpoint({
        operationId: 'createOrderCustom',
        security: [{ bearerAuth: [] }],
        requestMediaType: 'application/vnd.api+json',
        responseMediaType: 'application/vnd.api+json',
        responseHeaders: { 201: { 'X-Order-Id': { description: 'Order ID', schema: { type: 'string' } as unknown as StandardSchemaV1 } } },
        request: { body: dagSchema },
        responses: { 201: dagSchema },
      }),
      (ctx) => ctx.json({ ok: true }, 201)
    );

    const doc = await generateDocument(
      router.compileRoutes(),
      {
        toJsonSchema: () => ({
          type: 'object',
          properties: {
            billingCity: sharedCity,
            shippingCity: sharedCity,
          },
        }),
      }
    );

    const paths = doc.paths as Record<string, Record<string, any>>;
    const components = doc.components as { schemas?: Record<string, any> } | undefined;
    const op = paths['/orders']?.post;
    expect(op?.operationId).toBe('createOrderCustom');
    expect(op?.security).toEqual([{ bearerAuth: [] }]);
    expect(op?.requestBody?.content?.['application/vnd.api+json']).toBeDefined();
    expect(op?.responses?.['201']?.content?.['application/vnd.api+json']).toBeDefined();
    expect(op?.responses?.['201']?.headers?.['X-Order-Id']).toBeDefined();
    const refPath = (op?.requestBody?.content?.['application/vnd.api+json'] as { schema?: { $ref?: string } } | undefined)?.schema?.$ref;
    const compName = refPath?.replace('#/components/schemas/', '') ?? '';
    const resolved = components?.schemas?.[compName] as {
      properties?: Record<string, unknown>;
    } | undefined;
    expect(resolved?.properties?.billingCity).toEqual({ type: 'string', minLength: 2 });
    expect(resolved?.properties?.shippingCity).toEqual({ type: 'string', minLength: 2 });

    const protoDoc = await generateDocument(
      [makeRoute({ method: 'POST', pattern: '__proto__' })],
      {}
    );
    expect(({} as { post?: unknown }).post).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(protoDoc.paths, '__proto__')).toBe(false);
  });
});
