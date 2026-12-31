import { CURRENT_IR_SCHEMA_VERSION, INSPECT_PROVIDER, StageKind } from '@nextrush/stage-meta';
import type {
  CompiledRouteIR,
  Context,
  HttpMethod,
  RouteMetadata,
  StandardSchemaV1,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { scalarUiHtml, swaggerUiHtml } from '../docs-ui.js';
import { collectRoutesFromApp, generateDocument } from '../generate.js';
import { defaultConvert } from '../json-schema.js';
import { openapi } from '../middleware.js';

function makeRoute(def: {
  id?: number;
  method: HttpMethod;
  pattern: string;
  staticSegments?: readonly (string | null)[];
  params?: CompiledRouteIR['params'];
  isWildcard?: boolean;
  isAnyMethod?: boolean;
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
    ...(def.metadata !== undefined ? { metadata: def.metadata } : {}),
  };
}

describe('Schema conversion direction (input vs output)', () => {
  it('uses input JSON Schema for request targets and output JSON Schema for responses', async () => {
    const QuerySchema = z.object({
      page: z.coerce.number().default(1),
      tag: z.string().transform((s) => s.length),
    });
    const BodySchema = z.object({
      name: z.string().default('anon'),
      code: z.string().transform((s) => s.toUpperCase()),
    });
    const ResponseSchema = z.object({
      count: z.coerce.number().default(0),
    });

    const doc = await generateDocument(
      [
        makeRoute({
          method: 'POST',
          pattern: '/items',
          metadata: {
            request: {
              query: QuerySchema as unknown as StandardSchemaV1,
              body: BodySchema as unknown as StandardSchemaV1,
            },
            responses: {
              200: ResponseSchema as unknown as StandardSchemaV1,
            },
          },
        }),
      ],
      {}
    );

    const postOp = (doc.paths as Record<string, Record<string, any>>)['/items']!.post;
    const pageParam = (postOp.parameters as any[]).find((p) => p.name === 'page');
    const tagParam = (postOp.parameters as any[]).find((p) => p.name === 'tag');
    expect(pageParam.required).toBe(false);
    expect(tagParam.required).toBe(true);
    expect(tagParam.schema).toEqual({ type: 'string' });

    const bodySchema = postOp.requestBody.content['application/json'].schema;
    expect(bodySchema.properties.name).toBeDefined();
    expect(bodySchema.properties.code).toEqual({ type: 'string' });
    expect(bodySchema.required).toEqual(['code']);

    const respSchema = postOp.responses['200'].content['application/json'].schema;
    expect(respSchema.required).toContain('count');
  });

  it('caches input and output conversions separately for the same schema reference', async () => {
    const Shared = z.object({
      page: z.coerce.number().default(1),
    }) as unknown as StandardSchemaV1;

    const doc = await generateDocument(
      [
        makeRoute({
          method: 'POST',
          pattern: '/echo',
          metadata: {
            request: { body: Shared },
            responses: { 200: Shared },
          },
        }),
      ],
      {}
    );

    const postOp = (doc.paths as Record<string, Record<string, any>>)['/echo']!.post;
    const reqRef = postOp.requestBody.content['application/json'].schema.$ref as string;
    const resRef = postOp.responses['200'].content['application/json'].schema.$ref as string;
    expect(reqRef).not.toBe(resRef);
    const schemas = (doc.components as { schemas: Record<string, any> }).schemas;
    expect(schemas[reqRef.replace('#/components/schemas/', '')]!.required).toBeUndefined();
    expect(schemas[resRef.replace('#/components/schemas/', '')]!.required).toEqual(['page']);
  });

  it('defaultConvert honors explicit io argument', async () => {
    const S = z.object({
      n: z.coerce.number().default(1),
      t: z.string().transform((v) => v.length),
    }) as unknown as StandardSchemaV1;

    const input = (await defaultConvert(S, 'input')) as Record<string, any>;
    expect(input.properties.t).toEqual({ type: 'string' });
    expect(input.required).toEqual(['t']);
  });
});

describe('Recursive self-ref and $defs hoisting', () => {
  it('hoists recursive schemas into components.schemas and rewrites $ref: "#"', async () => {
    const TreeNode: z.ZodType = z.object({
      id: z.string(),
      get children() {
        return z.array(TreeNode);
      },
    });

    const doc = await generateDocument(
      [
        makeRoute({
          method: 'GET',
          pattern: '/tree',
          metadata: {
            responses: { 200: TreeNode as unknown as StandardSchemaV1 },
          },
        }),
      ],
      {}
    );

    const opSchema = (doc.paths as Record<string, Record<string, any>>)['/tree']!.get.responses['200'].content['application/json'].schema;
    expect(opSchema.$ref).toMatch(/^#\/components\/schemas\/[A-Za-z0-9._-]+$/);
    const compName = opSchema.$ref.replace('#/components/schemas/', '');
    const compSchema = (doc.components as { schemas: Record<string, any> }).schemas[compName];
    expect(compSchema.properties.children.items.$ref).toBe(`#/components/schemas/${compName}`);
    expect(JSON.stringify(doc)).not.toContain('"$ref":"#"');
  });

  it('hoists $defs entries into components.schemas and rewrites #/$defs/* references', async () => {
    const schemaWithDefs = { '~standard': { version: 1, vendor: 'custom' } } as StandardSchemaV1;
    const doc = await generateDocument(
      [
        makeRoute({
          method: 'GET',
          pattern: '/order',
          metadata: { responses: { 200: schemaWithDefs } },
        }),
      ],
      {
        toJsonSchema: () => ({
          type: 'object',
          properties: {
            address: { $ref: '#/$defs/Address' },
          },
          $defs: {
            Address: {
              type: 'object',
              properties: { city: { type: 'string' } },
              required: ['city'],
            },
          },
        }),
      }
    );

    const schemas = (doc.components as { schemas: Record<string, any> }).schemas;
    expect(schemas.Address).toEqual({
      type: 'object',
      properties: { city: { type: 'string' } },
      required: ['city'],
    });
    const orderSchema = (doc.paths as Record<string, Record<string, any>>)['/order']!.get.responses['200'].content['application/json'].schema;
    expect(orderSchema.properties.address.$ref).toBe('#/components/schemas/Address');
    expect(orderSchema.$defs).toBeUndefined();
  });
});

describe('OpenAPI 3.1 / 3.2 spec hygiene', () => {
  it('omits requestBody on GET, HEAD, and OPTIONS when expanding isAnyMethod', async () => {
    const Body = z.object({ x: z.string() }) as unknown as StandardSchemaV1;
    const doc = await generateDocument(
      [
        makeRoute({
          method: 'GET',
          pattern: '/any',
          isAnyMethod: true,
          metadata: { request: { body: Body } },
        }),
      ],
      {}
    );

    const pathItem = (doc.paths as Record<string, Record<string, any>>)['/any']!;
    expect(pathItem.get.requestBody).toBeUndefined();
    expect(pathItem.head.requestBody).toBeUndefined();
    expect(pathItem.options.requestBody).toBeUndefined();
    expect(pathItem.post.requestBody).toBeDefined();
    expect(pathItem.put.requestBody).toBeDefined();
    expect(pathItem.patch.requestBody).toBeDefined();
    expect(pathItem.delete.requestBody).toBeDefined();
  });

  it('filters forbidden OpenAPI header parameters (Accept, Content-Type, Authorization)', async () => {
    const Headers = z.object({
      Accept: z.string(),
      'Content-Type': z.string(),
      authorization: z.string(),
      'X-Request-Id': z.string(),
    }) as unknown as StandardSchemaV1;

    const doc = await generateDocument(
      [
        makeRoute({
          method: 'GET',
          pattern: '/h',
          metadata: { request: { headers: Headers } },
        }),
      ],
      {}
    );

    const params = (doc.paths as Record<string, Record<string, any>>)['/h']!.get.parameters as any[];
    expect(params.map((p) => p.name)).toEqual(['X-Request-Id']);
  });

  it('matches exclude prefixes on path segment boundaries only', async () => {
    const doc = await generateDocument(
      [
        makeRoute({ id: 1, method: 'GET', pattern: '/admin' }),
        makeRoute({ id: 2, method: 'GET', pattern: '/admin/users' }),
        makeRoute({ id: 3, method: 'GET', pattern: '/admin-public' }),
        makeRoute({ id: 4, method: 'GET', pattern: '/administrator' }),
      ],
      { exclude: ['/admin'] }
    );

    expect(Object.keys(doc.paths as object)).toEqual(['/admin-public', '/administrator']);
  });

  it('extracts query/header parameters from allOf compositions', async () => {
    const allOfSchema = { '~standard': { version: 1, vendor: 'custom' } } as StandardSchemaV1;
    const doc = await generateDocument(
      [
        makeRoute({
          method: 'GET',
          pattern: '/search',
          metadata: { request: { query: allOfSchema } },
        }),
      ],
      {
        toJsonSchema: () => ({
          allOf: [
            { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
            { type: 'object', properties: { page: { type: 'integer' } } },
          ],
        }),
      }
    );

    const params = (doc.paths as Record<string, Record<string, any>>)['/search']!.get.parameters as any[];
    expect(params).toEqual([
      { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
      { name: 'page', in: 'query', required: false, schema: { type: 'integer' } },
    ]);
  });

  it('maps authPolicy to security: [] on public routes and 401/403 default error responses', async () => {
    const doc = await generateDocument(
      [
        makeRoute({ id: 1, method: 'GET', pattern: '/health', metadata: { authPolicy: 'public' } }),
        makeRoute({ id: 2, method: 'GET', pattern: '/me', metadata: { authPolicy: 'authenticated' } }),
        makeRoute({ id: 3, method: 'DELETE', pattern: '/users/:id', metadata: { authPolicy: 'authorized' } }),
      ],
      {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
        security: [{ bearerAuth: [] }],
        defaultErrorResponses: true,
      }
    );

    const paths = doc.paths as Record<string, Record<string, any>>;
    expect(paths['/health']!.get.security).toEqual([]);
    expect(paths['/health']!.get.responses['401']).toBeUndefined();
    expect(paths['/me']!.get.responses['401'].content['application/json'].schema.$ref).toBe(
      '#/components/schemas/NextRushErrorEnvelope'
    );
    expect(paths['/me']!.get.responses['403']).toBeUndefined();
    expect(paths['/users/{id}']!.delete.responses['401']).toBeDefined();
    expect(paths['/users/{id}']!.delete.responses['403']).toBeDefined();
    expect((doc.components as any).schemas.NextRushErrorEnvelope).toBeDefined();
  });

  it('preserves mount prefix parameter constraints for unbaked child routers', async () => {
    const fakeApp = {
      compile: () => ({
        ir: {
          irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
          routes: [],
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
            prefix: '/tenants/:tenantId<uuid>',
            baked: false,
            router: {
              compileRoutes: () => [
                makeRoute({
                  id: 1,
                  method: 'GET',
                  pattern: '/users/:userId<int>',
                  params: [{ name: 'userId', segmentIndex: 1, constraint: { kind: 'int', raw: 'int' } }],
                }),
              ],
            },
          },
        ],
      }),
    };

    const routes = collectRoutesFromApp(fakeApp);
    const doc = await generateDocument(routes, {});
    const params = (doc.paths as Record<string, Record<string, any>>)['/tenants/{tenantId}/users/{userId}']!.get.parameters as any[];
    expect(params.find((p) => p.name === 'tenantId')?.schema).toEqual({ type: 'string', format: 'uuid' });
    expect(params.find((p) => p.name === 'userId')?.schema).toEqual({ type: 'integer', minimum: 0 });
  });

  it('merges differing sibling operation requestBody, security, and responses instead of silently dropping them', async () => {
    const BodyA = { '~standard': { version: 1, vendor: 'custom' } } as StandardSchemaV1;
    const BodyB = { '~standard': { version: 1, vendor: 'custom' } } as StandardSchemaV1;
    const ResA = { '~standard': { version: 1, vendor: 'custom' } } as StandardSchemaV1;
    const ResB = { '~standard': { version: 1, vendor: 'custom' } } as StandardSchemaV1;

    const doc = await generateDocument(
      [
        makeRoute({
          id: 1,
          method: 'POST',
          pattern: '/items/:id<int>',
          params: [{ name: 'id', segmentIndex: 1, constraint: { kind: 'int', raw: 'int' } }],
          metadata: {
            security: [{ apiKey: [] }],
            request: { body: BodyA },
            responses: { 200: ResA },
          },
        }),
        makeRoute({
          id: 2,
          method: 'POST',
          pattern: '/items/:id<uuid>',
          params: [{ name: 'id', segmentIndex: 1, constraint: { kind: 'uuid', raw: 'uuid' } }],
          metadata: {
            security: [{ bearerAuth: [] }],
            request: { body: BodyB },
            responses: { 200: ResB },
          },
        }),
      ],
      {
        toJsonSchema: (s) => {
          if (s === BodyA) return { type: 'object', properties: { a: { type: 'string' } } };
          if (s === BodyB) return { type: 'object', properties: { b: { type: 'number' } } };
          if (s === ResA) return { type: 'object', properties: { ra: { type: 'boolean' } } };
          return { type: 'object', properties: { rb: { type: 'integer' } } };
        },
      }
    );

    const op = (doc.paths as Record<string, Record<string, any>>)['/items/{id}']!.post;
    expect(op.security).toEqual([{ apiKey: [] }, { bearerAuth: [] }]);
    expect(op.requestBody.content['application/json'].schema.oneOf).toHaveLength(2);
    expect(op.responses['200'].content['application/json'].schema.oneOf).toHaveLength(2);
  });
});

describe('Docs UI & CSP hardening', () => {
  it('attaches nonce to external script tags in both Swagger and Scalar templates', () => {
    const swagger = swaggerUiHtml('/openapi.json', 'API', { nonce: 'abc123' });
    expect(swagger).toContain(
      'swagger-ui-bundle.js" integrity="sha384-cxafBeQ+zYROeFafGFxtFbnp1ICqeS9mG7+f0WWSHzhnrUvwg9Za5CCw6wgrHA7K" crossorigin="anonymous" nonce="abc123"'
    );
    const scalar = scalarUiHtml('/openapi.json', 'API', { nonce: 'abc123' });
    expect(scalar).toContain(
      'standalone.js" integrity="sha384-u/N+3N6pIEeVXuHl0044cGfxEcIxJIqZ1ED0wZUypHj1v1mCDTc2rO1iVOo57KJD" crossorigin="anonymous" nonce="abc123"'
    );
  });

  it('includes cross-origin assetsBaseUrl origin in auto-generated CSP and validates nonce before rendering', async () => {
    let rendered = false;
    const badMw = openapi({
      router: { compileRoutes: () => [] },
      getNonce: () => 'bad;nonce',
      ui: {
        html: () => {
          rendered = true;
          return '<html />';
        },
      },
    });
    const badCtx = {
      method: 'GET',
      path: '/docs',
      headers: {},
      state: {},
      set() {},
      html() {},
    } as unknown as Context;
    expect(() => badMw(badCtx, async () => undefined)).toThrow(/nonce/i);
    expect(rendered).toBe(false);

    const headers: Record<string, string> = {};
    const goodMw = openapi({
      router: { compileRoutes: () => [] },
      assetsBaseUrl: 'https://cdn.example.com/openapi',
      getNonce: () => 'validNonce123',
    });
    const goodCtx = {
      method: 'GET',
      path: '/docs',
      headers: {},
      state: {},
      set(k: string, v: string) {
        headers[k] = v;
      },
      html() {},
    } as unknown as Context;
    await goodMw(goodCtx, async () => undefined);
    expect(headers['Content-Security-Policy']).toContain('https://cdn.example.com');
  });
});
