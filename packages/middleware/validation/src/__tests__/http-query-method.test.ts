import { describe, expect, it } from 'vitest';
import { ValidationError } from '@nextrush/errors';
import { validate, validated } from '../validate.js';
import { catchErr, fake, mockCtx, tracker } from './_helpers.js';

describe('HTTP QUERY validation in @nextrush/validation', () => {
  it('validates QUERY body, query, and params simultaneously and populates validated(ctx)', async () => {
    const bodySchema = fake<{ term: string; limit: number }>((v) => {
      const obj = v as { term?: unknown; limit?: unknown } | null;
      if (obj && typeof obj.term === 'string') {
        return { value: { term: obj.term, limit: Number(obj.limit ?? 10) } };
      }
      return { issues: [{ message: 'term is required', path: ['term'] }] };
    });
    const querySchema = fake<{ cursor?: string }>((v) => ({ value: v as { cursor?: string } }));
    const paramsSchema = fake<{ tenantId: string }>((v) => ({ value: v as { tenantId: string } }));

    const ctx = mockCtx({
      params: { tenantId: 'acme' },
      query: { cursor: 'c_1' },
      body: { term: 'query', limit: '25' },
    });
    (ctx as { method: string }).method = 'QUERY';
    const t = tracker();

    await validate({ body: bodySchema, query: querySchema, params: paramsSchema })(ctx, t.next);

    expect(t.called()).toBe(true);
    expect(validated(ctx).body).toEqual({ term: 'query', limit: 25 });
    expect(validated(ctx).query).toEqual({ cursor: 'c_1' });
    expect(validated(ctx).params).toEqual({ tenantId: 'acme' });

    const badCtx = mockCtx({ body: {} });
    (badCtx as { method: string }).method = 'QUERY';
    const err = await catchErr(validate({ body: bodySchema })(badCtx, tracker().next));
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.issues.map((i) => i.path)).toEqual(['body.term']);
  });
});
