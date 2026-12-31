import { describe, expect, it, vi } from 'vitest';
import type { CompiledRouteIR, StandardSchemaV1 } from '@nextrush/types';
import { generateDocument } from '../generate.js';

function makeRoute(overrides: Partial<CompiledRouteIR>): CompiledRouteIR {
  return {
    id: 1,
    method: 'GET',
    pattern: '/items',
    params: [],
    isWildcard: false,
    isAnyMethod: false,
    autoHead: false,
    ...overrides,
  } as CompiledRouteIR;
}

describe('@nextrush/openapi schema direction and default error responses', () => {
  it('uses jsonSchema.input for requestBody and jsonSchema.output for responses when a schema is shared', async () => {
    const sharedSchema = {
      '~standard': {
        version: 1 as const,
        vendor: 'dual-shape',
        validate: (value: unknown) => ({ value }),
        jsonSchema: {
          input: () => ({
            type: 'object',
            properties: { subject: { type: 'string' } },
            required: ['subject'],
          }),
          output: () => ({
            type: 'object',
            properties: { id: { type: 'integer' }, subject: { type: 'string' } },
            required: ['id', 'subject'],
          }),
        },
      },
    } as unknown as StandardSchemaV1;

    const doc = await generateDocument(
      [
        makeRoute({
          id: 1,
          method: 'POST',
          pattern: '/tickets',
          metadata: {
            request: { body: sharedSchema },
            responses: { 201: sharedSchema },
          },
        }),
        makeRoute({
          id: 2,
          method: 'GET',
          pattern: '/tickets/:id',
          metadata: {
            responses: { 200: sharedSchema },
          },
        }),
      ],
      { info: { title: 'Dual', version: '1.0.0' } }
    );

    const paths = doc.paths as Record<string, Record<string, any>>;
    const components = (doc.components as { schemas?: Record<string, any> }).schemas ?? {};

    const reqSchemaRef = paths['/tickets']!.post.requestBody.content['application/json'].schema;
    const reqSchema = reqSchemaRef.$ref
      ? components[reqSchemaRef.$ref.replace('#/components/schemas/', '')]
      : reqSchemaRef;

    const res201Ref = paths['/tickets']!.post.responses['201'].content['application/json'].schema;
    const res201Schema = res201Ref.$ref
      ? components[res201Ref.$ref.replace('#/components/schemas/', '')]
      : res201Ref;

    expect(reqSchema.properties.id).toBeUndefined();
    expect(reqSchema.required).toEqual(['subject']);
    expect(res201Schema.properties.id).toEqual({ type: 'integer' });
    expect(res201Schema.required).toEqual(['id', 'subject']);
  });

  it('deduplicates shared schemas with identical input/output JSON Schemas into one component', async () => {
    const sameShape = {
      '~standard': {
        version: 1 as const,
        vendor: 'same-shape',
        validate: (value: unknown) => ({ value }),
        jsonSchema: {
          input: () => ({ title: 'Tag', type: 'object', properties: { name: { type: 'string' } } }),
          output: () => ({ title: 'Tag', type: 'object', properties: { name: { type: 'string' } } }),
        },
      },
    } as unknown as StandardSchemaV1;

    const doc = await generateDocument(
      [
        makeRoute({
          id: 1,
          method: 'POST',
          pattern: '/tags',
          metadata: { request: { body: sameShape }, responses: { 201: sameShape } },
        }),
      ],
      {}
    );

    const schemas = (doc.components as { schemas: Record<string, unknown> }).schemas;
    expect(Object.keys(schemas)).toEqual(['Tag']);
  });

  it('calls custom toJsonSchema converters with only one argument (preserves z.toJSONSchema compatibility)', async () => {
    const s = { '~standard': { version: 1 as const, vendor: 'custom', validate: (v: unknown) => ({ value: v }) } } as unknown as StandardSchemaV1;
    const converter = vi.fn(() => ({ type: 'object', properties: { a: { type: 'string' } } }));

    await generateDocument(
      [makeRoute({ id: 1, method: 'POST', pattern: '/x', metadata: { request: { body: s } } })],
      { toJsonSchema: converter }
    );

    expect(converter).toHaveBeenCalledTimes(1);
    expect(converter.mock.calls[0]).toHaveLength(1);
  });

  it('routes non-serializable converted schemas (BigInt / throwing toJSON) to onSchemaError without throwing', async () => {
    const bigIntSchema = { '~standard': { version: 1 as const, vendor: 'bi', validate: (v: unknown) => ({ value: v }) } } as unknown as StandardSchemaV1;
    const badToJsonSchema = { '~standard': { version: 1 as const, vendor: 'bad', validate: (v: unknown) => ({ value: v }) } } as unknown as StandardSchemaV1;
    const onSchemaError = vi.fn();

    const doc = await generateDocument(
      [
        makeRoute({ id: 1, method: 'GET', pattern: '/a', metadata: { responses: { 200: bigIntSchema } } }),
        makeRoute({ id: 2, method: 'GET', pattern: '/b', metadata: { responses: { 200: badToJsonSchema } } }),
      ],
      {
        toJsonSchema: (schema) => {
          if (schema === bigIntSchema) return { type: 'integer', minimum: 1n };
          return {
            type: 'object',
            toJSON() {
              throw new Error('toJSON boom');
            },
          };
        },
        onSchemaError,
      }
    );

    expect(doc.openapi).toBe('3.1.0');
    expect(onSchemaError).toHaveBeenCalledTimes(2);
  });

  it('emits 500 NextRushErrorEnvelope on every route and 401/403 per authPolicy without overwriting merged explicit responses', async () => {
    const custom500 = {
      '~standard': {
        version: 1 as const,
        vendor: 'custom',
        validate: (v: unknown) => ({ value: v }),
        jsonSchema: {
          output: () => ({ type: 'object', properties: { custom: { type: 'string' } }, required: ['custom'] }),
        },
      },
    } as unknown as StandardSchemaV1;

    const doc = await generateDocument(
      [
        makeRoute({ id: 1, method: 'GET', pattern: '/public', metadata: { authPolicy: 'public' } }),
        makeRoute({ id: 2, method: 'GET', pattern: '/me', metadata: { authPolicy: 'authenticated' } }),
        makeRoute({ id: 3, method: 'DELETE', pattern: '/admin', metadata: { authPolicy: 'authorized' } }),
        makeRoute({ id: 4, method: 'POST', pattern: '/hook', metadata: { authPolicy: 'webhook-hmac' } }),
        makeRoute({ id: 5, method: 'GET', pattern: '/u/:id<int>', metadata: { responses: { 500: custom500 } } }),
        makeRoute({ id: 6, method: 'GET', pattern: '/u/:id<uuid>' }),
      ],
      { defaultErrorResponses: true }
    );

    const paths = doc.paths as Record<string, Record<string, any>>;
    const envelopeRef = { $ref: '#/components/schemas/NextRushErrorEnvelope' };

    expect(paths['/public']!.get.responses['500'].content['application/json'].schema).toEqual(envelopeRef);
    expect(paths['/public']!.get.responses['401']).toBeUndefined();
    expect(paths['/me']!.get.responses['401'].content['application/json'].schema).toEqual(envelopeRef);
    expect(paths['/me']!.get.responses['403']).toBeUndefined();
    expect(paths['/admin']!.delete.responses['401'].content['application/json'].schema).toEqual(envelopeRef);
    expect(paths['/admin']!.delete.responses['403'].content['application/json'].schema).toEqual(envelopeRef);
    expect(paths['/hook']!.post.responses['401'].content['application/json'].schema).toEqual(envelopeRef);
    expect(paths['/hook']!.post.responses['403']).toBeUndefined();
    expect(paths['/u/{id}']!.get.responses['500'].content['application/json'].schema.properties.custom).toEqual({
      type: 'string',
    });
    expect((doc.components as any).schemas.NextRushErrorEnvelope.properties.schema.const).toBe(
      'nextrush.error.v1'
    );
  });
});
