import { appFetch } from './_test-fetch';
import { describe, expect, it } from 'vitest';
import { openapi } from '@nextrush/openapi';
import { createApp } from '../index.js';
import {
  AcceptQuery,
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpQuery,
  Module,
  Post,
  Returns,
  Summary,
  Tags,
  Validate,
  registerModule,
  type AppLike,
  type StandardSchemaV1,
} from '../class.js';

function makeJsonSchema<T>(jsonSchema: Record<string, unknown>): StandardSchemaV1<T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: (value) => ({ value: value as T }),
    },
    toJSONSchema: () => jsonSchema,
  } as StandardSchemaV1<T>;
}

describe('P2.2 — FastAPI-Grade Automated OpenAPI 3.1 Inference (@Validate + @Returns + @HttpCode + @Tags)', () => {
  it('auto-emits OpenAPI 3.1 requestBody, query/header parameters, controller+route tags, and multi-status @Returns + @HttpCode responses', async () => {
    const CreateOrderBody = makeJsonSchema({
      type: 'object',
      properties: { sku: { type: 'string' }, qty: { type: 'integer' } },
      required: ['sku', 'qty'],
    });
    const OrderQuery = makeJsonSchema({
      type: 'object',
      properties: { dryRun: { type: 'boolean' } },
    });
    const OrderHeaders = makeJsonSchema({
      type: 'object',
      properties: { 'x-idempotency-key': { type: 'string' } },
      required: ['x-idempotency-key'],
    });
    const OrderResponse = makeJsonSchema({
      type: 'object',
      properties: { id: { type: 'string' }, status: { type: 'string' } },
      required: ['id', 'status'],
    });
    const ConflictResponse = makeJsonSchema({
      type: 'object',
      properties: { error: { type: 'string' } },
      required: ['error'],
    });

    @Controller('/orders')
    @Tags('Orders')
    class OrdersController {
      @Post('/:orgId')
      @Summary('Create an order')
      @Tags('Checkout')
      @HttpCode(201)
      @Validate({ body: CreateOrderBody, query: OrderQuery, headers: OrderHeaders })
      @Returns(201, OrderResponse, { description: 'Order created' })
      @Returns(409, ConflictResponse, { description: 'Duplicate idempotency key' })
      create(@Body() body: { sku: string; qty: number }) {
        return { id: 'ord_1', status: 'created', ...body };
      }

      @Delete('/:orgId/:orderId')
      @HttpCode(204)
      remove() {
        return undefined;
      }
    }

    @Module({ controllers: [OrdersController] })
    class OrdersModule {}

    const app = createApp();
    app.use(
      openapi({
        router: app.router!,
        info: { title: 'Orders API', version: '2.0.0' },
        toJsonSchema: (s) =>
          (s as unknown as { toJSONSchema(): Record<string, unknown> }).toJSONSchema(),
      }),
    );
    registerModule(app as unknown as AppLike, OrdersModule);
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/openapi.json'));
    expect(res.status).toBe(200);
    const doc = (await res.json()) as {
      openapi: string;
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };

    expect(doc.openapi).toBe('3.1.0');
    const postOp = doc.paths['/orders/{orgId}']?.post as {
      summary: string;
      tags: string[];
      parameters: { name: string; in: string; required: boolean }[];
      requestBody: { content: { 'application/json': { schema: Record<string, unknown> } } };
      responses: Record<string, { description: string; content?: unknown }>;
    };
    expect(postOp.summary).toBe('Create an order');
    expect(postOp.tags).toEqual(['Orders', 'Checkout']);
    expect(postOp.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'orgId', in: 'path', required: true }),
        expect.objectContaining({ name: 'dryRun', in: 'query', required: false }),
        expect.objectContaining({ name: 'x-idempotency-key', in: 'header', required: true }),
      ]),
    );
    expect(postOp.requestBody.content['application/json'].schema).toEqual({
      type: 'object',
      properties: { sku: { type: 'string' }, qty: { type: 'integer' } },
      required: ['sku', 'qty'],
    });
    expect(postOp.responses['201']?.description).toBe('Order created');
    expect(postOp.responses['409']?.description).toBe('Duplicate idempotency key');

    const delOp = doc.paths['/orders/{orgId}/{orderId}']?.delete as {
      tags: string[];
      responses: Record<string, { description: string }>;
    };
    expect(delOp.tags).toEqual(['Orders']);
    expect(delOp.responses['204']?.description).toBe('No Content');
  });

  it('auto-upgrades to OpenAPI 3.2.0 and emits paths[p].query for @HttpQuery + @AcceptQuery', async () => {
    const SearchBody = makeJsonSchema({
      type: 'object',
      properties: { status: { type: 'string' } },
      required: ['status'],
    });
    const SearchResult = makeJsonSchema({
      type: 'object',
      properties: { count: { type: 'integer' } },
      required: ['count'],
    });

    @Controller('/orders')
    @Tags('Orders')
    class QueryOrdersController {
      @HttpQuery('/search')
      @AcceptQuery('application/json', 'application/sql')
      @Summary('Query orders')
      @Validate({ body: SearchBody })
      @Returns(200, SearchResult, { description: 'Matching orders' })
      search(@Body() body: { status: string }) {
        return { count: body.status.length };
      }
    }

    @Module({ controllers: [QueryOrdersController] })
    class QueryOrdersModule {}

    const app = createApp();
    app.use(
      openapi({
        router: app.router!,
        info: { title: 'Orders Query API', version: '2.0.0' },
        toJsonSchema: (s) =>
          (s as unknown as { toJSONSchema(): Record<string, unknown> }).toJSONSchema(),
      }),
    );
    registerModule(app as unknown as AppLike, QueryOrdersModule);
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/openapi.json'));
    expect(res.status).toBe(200);
    const doc = (await res.json()) as {
      openapi: string;
      paths: Record<
        string,
        Record<
          string,
          {
            summary?: string;
            tags?: string[];
            requestBody?: { content: Record<string, { schema: Record<string, unknown> }> };
            responses?: Record<string, { description: string }>;
          }
        >
      >;
    };

    expect(doc.openapi).toBe('3.2.0');
    const queryOp = doc.paths['/orders/search']?.query;
    expect(queryOp?.summary).toBe('Query orders');
    expect(queryOp?.tags).toEqual(['Orders']);
    expect(Object.keys(queryOp?.requestBody?.content ?? {})).toEqual([
      'application/json',
      'application/sql',
    ]);
    expect(queryOp?.responses?.['200']?.description).toBe('Matching orders');
  });
});
