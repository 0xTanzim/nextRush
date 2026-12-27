import {
  AcceptQuery,
  Body,
  Controller,
  HttpQuery,
  Param,
  Query,
  Validate,
  type StandardSchemaV1,
} from '@nextrush/class';
import { describe, expect, it } from 'vitest';
import { createTestModule } from '../index.js';

const searchSchema: StandardSchemaV1<{ q: string }, { q: string }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate(value: unknown) {
      if (
        typeof value === 'object' &&
        value !== null &&
        'q' in value &&
        typeof (value as { q?: unknown }).q === 'string' &&
        (value as { q: string }).q.trim().length > 0
      ) {
        return { value: { q: (value as { q: string }).q.trim() } };
      }
      return { issues: [{ message: 'q is required', path: ['q'] }] };
    },
  },
};

describe('HTTP QUERY composition in @nextrush/testing', () => {
  it('composes @HttpQuery, @AcceptQuery, @Validate, @Param, @Query, and @Body in createTestModule()', async () => {
    @Controller('/tenants')
    class TenantSearchController {
      @HttpQuery('/:tenantId/search')
      @AcceptQuery('application/json')
      @Validate(searchSchema)
      search(
        @Param('tenantId') tenantId: string,
        @Query('page') page: string | undefined,
        @Body() body: { q: string }
      ) {
        return { tenantId, page, q: body.q };
      }
    }

    const ref = await createTestModule({
      controllers: [TenantSearchController],
      bodyParser: true,
    }).compile();

    const ok = await ref.request('QUERY', '/tenants/acme/search', { q: '  hello  ' }, {
      headers: { 'content-type': 'application/json' },
      query: { page: '3' },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('accept-query')).toBe('application/json');
    expect(ok.body).toEqual({ tenantId: 'acme', page: '3', q: 'hello' });

    const badMedia = await ref.request('QUERY', '/tenants/acme/search', { q: 'hello' }, {
      headers: { 'content-type': 'text/plain' },
    });
    expect(badMedia.status).toBe(415);
    expect(badMedia.headers.get('accept-query')).toBe('application/json');

    const badBody = await ref.request('QUERY', '/tenants/acme/search', { q: '   ' }, {
      headers: { 'content-type': 'application/json' },
    });
    expect(badBody.status).toBe(400);

    await ref.close();
  });
});
