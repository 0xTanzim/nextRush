import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  Post,
  Query,
  registerModule,
  type StandardSchemaV1,
} from '../index.js';

function makeObjectSchema<T extends Record<string, unknown>>(
  validateFn: (input: unknown) => { value: T } | { issues: { message: string; path?: string[] }[] },
): StandardSchemaV1<unknown, T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: validateFn,
    },
  };
}

describe('single-decorator validated params and RegisterOptions.validation defaults', () => {
  it('validates @Body(schema), @Query(schema), @Param(schema), inherits RegisterOptions.validation, and populates OpenAPI metadata', async () => {
    const createTenantSchema = makeObjectSchema<{ name: string }>((raw) => {
      if (typeof raw !== 'object' || raw === null || typeof (raw as { name?: unknown }).name !== 'string') {
        return { issues: [{ message: 'name must be a string', path: ['name'] }] };
      }
      return { value: { name: (raw as { name: string }).name.trim() } };
    });

    const querySchema = makeObjectSchema<{ page: number }>((raw) => {
      const pageStr =
        typeof raw === 'object' && raw !== null ? (raw as { page?: unknown }).page : undefined;
      const page = Number(pageStr);
      if (!Number.isInteger(page) || page < 1) {
        return { issues: [{ message: 'page must be a positive integer', path: ['page'] }] };
      }
      return { value: { page } };
    });

    const paramsSchema = makeObjectSchema<{ id: string }>((raw) => {
      const id = typeof raw === 'object' && raw !== null ? (raw as { id?: unknown }).id : undefined;
      if (typeof id !== 'string' || !id.startsWith('t_')) {
        return { issues: [{ message: 'id must start with t_', path: ['id'] }] };
      }
      return { value: { id } };
    });

    @Controller('/tenants')
    class TenantsController {
      @Post('/')
      create(@Body(createTenantSchema) body: { name: string }) {
        return { created: body.name };
      }

      @Get('/:id')
      show(
        @Param(paramsSchema) params: { id: string },
        @Query(querySchema) query: { page: number },
      ) {
        return { id: params.id, page: query.page };
      }
    }

    @Module({ controllers: [TenantsController] })
    class TenantsModule {}

    const app = createApp({ router: createRouter() });
    app.use(async (ctx, next) => {
      if (ctx.method === 'POST') {
        const text = await ctx.bodySource.text();
        ctx.body = JSON.parse(text);
      }
      await next();
    });

    const reg = registerModule(app, TenantsModule, {
      prefix: '/api',
      validation: { errorStatus: 422 },
    });
    const handler = toFetchHandler(app);

    const invalidBody = await handler(
      new Request('http://localhost/api/tenants', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 123 }),
      }),
    );
    expect(invalidBody.status).toBe(422);

    const validBody = await handler(
      new Request('http://localhost/api/tenants', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '  Acme School  ' }),
      }),
    );
    expect(validBody.status).toBe(200);
    expect(await validBody.json()).toEqual({ created: 'Acme School' });

    const invalidParam = await handler(new Request('http://localhost/api/tenants/bad?page=1'));
    expect(invalidParam.status).toBe(422);

    const validGet = await handler(new Request('http://localhost/api/tenants/t_42?page=2'));
    expect(validGet.status).toBe(200);
    expect(await validGet.json()).toEqual({ id: 't_42', page: 2 });

    const postRoute = reg.graph.routes.find((r) => r.method === 'POST');
    expect(postRoute?.metadata?.request?.body).toBe(createTenantSchema);
    const getRoute = reg.graph.routes.find((r) => r.method === 'GET');
    expect(getRoute?.metadata?.request?.params).toBe(paramsSchema);
    expect(getRoute?.metadata?.request?.query).toBe(querySchema);
  });
});
