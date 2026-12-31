import type { StandardSchemaV1 } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { Controller, Endpoint, Get, getControllerMetadata, HttpCode } from '../decorators.js';
import { buildRouteDocMetadata } from '../route-doc-metadata.js';

describe('Class route documentation metadata parity with @nextrush/types RouteMetadata', () => {
  it('preserves operationId, security, requestMediaType, responseMediaType, responseHeaders, and statusCode when merging @Endpoint decorators', () => {
    const headerSchema = {
      '~standard': { version: 1, vendor: 'custom', validate: (v: unknown) => ({ value: v }) },
    } as unknown as StandardSchemaV1;

    @Controller('/orders')
    class OrdersController {
      @Get('/')
      @HttpCode(201)
      @Endpoint({
        operationId: 'listOrders',
        security: [{ bearerAuth: ['orders:read'] }],
        requestMediaType: 'application/vnd.api+json',
        responseMediaType: 'application/vnd.api+json',
        responseHeaders: {
          201: { 'X-Order-Id': { description: 'Created order ID', schema: headerSchema } },
        },
      })
      @Endpoint({
        summary: 'List orders',
        statusCode: 202,
      })
      list() {
        return [];
      }
    }

    const ctrlMeta = getControllerMetadata(OrdersController)!;
    const route = ctrlMeta.routes[0]!;
    const doc = buildRouteDocMetadata(ctrlMeta, route)!;

    expect(doc.operationId).toBe('listOrders');
    expect(doc.security).toEqual([{ bearerAuth: ['orders:read'] }]);
    expect(doc.requestMediaType).toBe('application/vnd.api+json');
    expect(doc.responseMediaType).toBe('application/vnd.api+json');
    expect(doc.responseHeaders).toEqual({
      201: { 'X-Order-Id': { description: 'Created order ID', schema: headerSchema } },
    });
    expect(doc.summary).toBe('List orders');
    expect(doc.statusCode).toBe(201);
  });
});
