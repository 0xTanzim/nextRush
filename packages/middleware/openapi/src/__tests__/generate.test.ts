import type { CompiledRouteIR, HttpMethod, RouteMetadata, StandardSchemaV1 } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { extractPathParams, generateDocument, toOpenApiPath } from '../generate.js';
import { openapi } from '../index.js';
import type { SchemaConverter } from '../types.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

function schemaWith(json: unknown): StandardSchemaV1 {
  return {
    '~standard': { version: 1, vendor: 'test', validate: () => ({ value: {} }) },
    __json: json,
  } as unknown as StandardSchemaV1;
}
const convert: SchemaConverter = (s) => (s as { __json?: unknown }).__json ?? {};

function route(
  def: {
    method: HttpMethod;
    path: string;
    metadata?: RouteMetadata;
    isAnyMethod?: boolean;
  }
): CompiledRouteIR {
  const handler = () => undefined;
  return {
    id: 2,
    method: def.method,
    pattern: def.path,
    staticSegments: [],
    params: [],
    isWildcard: false,
    allowHeader: def.method,
    caps: 0,
    executionTier: 'route-first-lean',
    stages: [],
    handler,
    autoHead: false,
    ...(def.metadata !== undefined ? { metadata: def.metadata } : {}),
    ...(def.isAnyMethod !== undefined ? { isAnyMethod: def.isAnyMethod } : {}),
  };
}

describe('toOpenApiPath / extractPathParams', () => {
  it('converts :param to {param} and extracts param names', () => {
    expect(toOpenApiPath('/users/:id/posts/:postId')).toBe('/users/{id}/posts/{postId}');
    expect(extractPathParams('/users/:id/posts/:postId')).toEqual(['id', 'postId']);
  });
});

describe('generateDocument', () => {
  it('produces a valid empty 3.1 doc and applies info overrides', async () => {
    const doc = await generateDocument([], {});
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info).toEqual({ title: 'API', version: '1.0.0' });
    expect(doc.paths).toEqual({});
    const overridden = await generateDocument([], {
      info: { title: 'My API', version: '2.0.0', description: 'x' },
    });
    expect(overridden.info).toEqual({ title: 'My API', version: '2.0.0', description: 'x' });
  });

  it('adds a path + operation with operationId and default responses', async () => {
    const doc = await generateDocument([route({ method: 'GET', path: '/health' })], {});
    expect(doc).toEqual({
      openapi: '3.1.0',
      info: { title: 'API', version: '1.0.0' },
      paths: {
        '/health': {
          get: {
            operationId: 'get_health',
            responses: { default: { description: 'Response' } },
          },
        },
      },
    });
  });

  it('converts path params and emits path parameters', async () => {
    const doc = await generateDocument([route({ method: 'GET', path: '/users/:id' })], {});
    expect(doc.paths).toEqual({
      '/users/{id}': {
        get: {
          operationId: 'get_users_id',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { default: { description: 'Response' } },
        },
      },
    });
    expect(Object.keys(doc.paths as object)).toEqual(['/users/{id}']);
  });

  it('emits requestBody from request.body', async () => {
    const body = schemaWith({ type: 'object', properties: { name: { type: 'string' } } });
    const doc = await generateDocument(
      [route({ method: 'POST', path: '/users', metadata: { request: { body } } })],
      { toJsonSchema: convert }
    );
    const paths = doc.paths as Record<string, any>;
    expect(paths['/users'].post.requestBody.content['application/json'].schema).toEqual({
      type: 'object',
      properties: { name: { type: 'string' } },
    });
  });

  it('decomposes request.query into query parameters', async () => {
    const query = schemaWith({
      type: 'object',
      properties: { q: { type: 'string' }, page: { type: 'number' } },
      required: ['q'],
    });
    const doc = await generateDocument(
      [route({ method: 'GET', path: '/search', metadata: { request: { query } } })],
      { toJsonSchema: convert }
    );
    const params = (doc.paths as Record<string, any>)['/search'].get.parameters;
    expect(params).toContainEqual({ name: 'q', in: 'query', required: true, schema: { type: 'string' } });
    expect(params).toContainEqual({
      name: 'page',
      in: 'query',
      required: false,
      schema: { type: 'number' },
    });
  });

  it('emits responses with description + content', async () => {
    const res = schemaWith({ type: 'object' });
    const doc = await generateDocument(
      [route({ method: 'POST', path: '/users', metadata: { responses: { 201: res } } })],
      { toJsonSchema: convert }
    );
    const responses = (doc.paths as Record<string, any>)['/users'].post.responses;
    expect(responses['201']).toEqual({
      description: 'Created',
      content: { 'application/json': { schema: { type: 'object' } } },
    });
  });

  it('carries summary/description/tags/deprecated', async () => {
    const doc = await generateDocument(
      [
        route({
          method: 'GET',
          path: '/x',
          metadata: { summary: 'S', description: 'D', tags: ['t'], deprecated: true },
        }),
      ],
      {}
    );
    const op = (doc.paths as Record<string, any>)['/x'].get;
    expect(op.summary).toBe('S');
    expect(op.description).toBe('D');
    expect(op.tags).toEqual(['t']);
    expect(op.deprecated).toBe(true);
  });

  it.each([
    {
      label: 'visibility:internal routes',
      hidden: route({ method: 'GET', path: '/secret', metadata: { visibility: 'internal' } }),
      options: {},
    },
    {
      label: 'excluded path prefixes',
      hidden: route({ method: 'GET', path: '/internal/metrics' }),
      options: { exclude: ['/internal'] },
    },
  ])('skips $label', async ({ hidden, options }) => {
    const doc = await generateDocument([hidden, route({ method: 'GET', path: '/public' })], options);
    expect(doc.paths).toEqual({
      '/public': {
        get: { operationId: 'get_public', responses: { default: { description: 'Response' } } },
      },
    });
    expect(Object.keys(doc.paths as object)).toEqual(['/public']);
  });

  it('expands an isAnyMethod route into an operation for every standard HTTP method (T016)', async () => {
    const doc = await generateDocument(
      [{ ...route({ method: 'GET', path: '/proxy' }), isAnyMethod: true }],
      {}
    );
    const pathItem = (doc.paths as Record<string, any>)['/proxy'];
    const verbs = ['get', 'post', 'put', 'delete', 'patch', 'head', 'options'];
    expect(pathItem).toEqual(
      Object.fromEntries(
        verbs.map((verb) => [
          verb,
          { operationId: `${verb}_proxy`, responses: { default: { description: 'Response' } } },
        ])
      )
    );
    expect(Object.keys(pathItem)).toEqual(verbs);
    expect(pathItem.query).toBeUndefined();
  });

  it('auto-upgrades openapi version to 3.2.0 when a QUERY route is present and emits paths[p].query', async () => {
    const body = schemaWith({ type: 'object', properties: { filter: { type: 'string' } } });
    const doc = await generateDocument(
      [
        route({
          method: 'QUERY',
          path: '/search',
          metadata: {
            summary: 'Search',
            acceptQuery: ['application/json', 'application/graphql'],
            request: { body },
            responses: { 200: schemaWith({ type: 'array' }) },
          },
        }),
      ],
      { toJsonSchema: convert }
    );

    expect(doc.openapi).toBe('3.2.0');
    const pathItem = (doc.paths as Record<string, any>)['/search'];
    expect(pathItem).toEqual({
      query: {
        operationId: 'query_search',
        summary: 'Search',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', properties: { filter: { type: 'string' } } },
            },
            'application/graphql': {
              schema: { type: 'object', properties: { filter: { type: 'string' } } },
            },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { type: 'array' } },
            },
          },
          '415': { description: 'Unsupported Media Type' },
        },
      },
    });
    expect(Object.keys(pathItem.query.requestBody.content)).toEqual([
      'application/json',
      'application/graphql',
    ]);
  });

  it('keeps openapi 3.1.0 when QUERY routes are internal or excluded, and fails fast if 3.1.0 is forced on active QUERY routes', async () => {
    const hiddenDoc = await generateDocument(
      [
        route({ method: 'QUERY', path: '/internal/q' }),
        route({ method: 'QUERY', path: '/secret', metadata: { visibility: 'internal' } }),
        route({ method: 'GET', path: '/health' }),
      ],
      { exclude: ['/internal'] }
    );
    expect(hiddenDoc.openapi).toBe('3.1.0');

    await expect(
      generateDocument([route({ method: 'QUERY', path: '/search' })], { openapiVersion: '3.1.0' })
    ).rejects.toThrow(/3\.2\.0/);
  });

  it('expands isAnyMethod with query when openapiVersion is 3.2.0', async () => {
    const doc = await generateDocument(
      [{ ...route({ method: 'GET', path: '/proxy' }), isAnyMethod: true }],
      { openapiVersion: '3.2.0' }
    );
    expect(doc.openapi).toBe('3.2.0');
    const pathItem = (doc.paths as Record<string, any>)['/proxy'];
    expect(pathItem.query).toEqual({
      operationId: 'query_proxy',
      responses: { default: { description: 'Response' } },
    });
    expect(pathItem.query.operationId).toBe('query_proxy');
    expect(Object.keys(pathItem)).toEqual([
      'get',
      'post',
      'put',
      'delete',
      'patch',
      'query',
      'head',
      'options',
    ]);
  });

  it('scopes acceptQuery strictly to query verbs and emits requestBody + 415 for schema-less QUERY routes', async () => {
    const bodySchema = schemaWith({ type: 'object', properties: { filter: { type: 'string' } } });
    const doc = await generateDocument(
      [
        {
          ...route({
            method: 'GET',
            path: '/any-endpoint',
            metadata: { acceptQuery: ['application/sql'], request: { body: bodySchema } },
          }),
          isAnyMethod: true,
        },
        route({
          method: 'QUERY',
          path: '/dsl-search',
          metadata: {
            acceptQuery: ['application/sql', 'application/json'],
          },
        }),
      ],
      { openapiVersion: '3.2.0', toJsonSchema: convert }
    );

    const anyItem = (doc.paths as Record<string, any>)['/any-endpoint'];
    expect(Object.keys(anyItem.post.requestBody.content)).toEqual(['application/json']);
    expect(Object.keys(anyItem.query.requestBody.content)).toEqual(['application/sql']);

    const dslItem = (doc.paths as Record<string, any>)['/dsl-search'];
    expect(dslItem.query.requestBody).toEqual({
      required: true,
      content: {
        'application/sql': { schema: { type: 'string' } },
        'application/json': { schema: { type: 'object' } },
      },
    });
    expect(dslItem.query.responses['415']).toEqual({ description: 'Unsupported Media Type' });
  });

  it('serves OpenAPI 3.2.0 end-to-end through openapi({ router, openapiVersion: "3.2.0" })', async () => {
    const mw = openapi({
      router: {
        compileRoutes: () => [route({ method: 'GET', path: '/health' })],
      },
      openapiVersion: '3.2.0',
    });

    let body: unknown;
    let status = 200;
    const ctx = {
      method: 'GET',
      path: '/openapi.json',
      set: () => {},
      html: () => {},
      json: (data: unknown) => {
        body = data;
      },
      send: (raw: unknown) => {
        body = typeof raw === 'string' ? JSON.parse(raw) : raw;
      },
      get status() {
        return status;
      },
      set status(val: number) {
        status = val;
      },
    };
    await mw(ctx as never, async () => {});
    expect(status).toBe(200);
    expect((body as { openapi: string }).openapi).toBe('3.2.0');
  });
});
