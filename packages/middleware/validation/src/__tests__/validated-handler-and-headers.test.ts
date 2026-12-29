import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  ROUTE_METADATA,
  StageEffects,
  classifyStageEffects,
} from '@nextrush/stage-meta';
import type { Context } from '@nextrush/types';
import {
  validate,
  validated,
  validatedHandler,
  ValidationError,
  type InferValidated,
  type RequestSchemas,
  type ValidationTarget,
} from '../index.js';

function createMockCtx(overrides: Partial<Context> = {}): Context {
  const ctx: Record<string, unknown> = {
    body: undefined,
    query: {},
    params: {},
    headers: {},
    state: {},
    get: (name: string) => {
      const headers = ctx.headers as Record<string, string | undefined>;
      return headers[name.toLowerCase()];
    },
    readBody: async () => ctx.body,
    ...overrides,
  };
  return ctx as unknown as Context;
}

describe('@nextrush/validation — headers target, InferValidated, and validatedHandler', () => {
  it('validates headers target and exposes validated.headers(ctx)', async () => {
    const schemas = {
      headers: z.object({
        'x-tenant-id': z.string().min(1),
      }),
    } satisfies RequestSchemas;

    const target: ValidationTarget = 'headers';
    expect(target).toBe('headers');

    const mw = validate(schemas);
    const okCtx = createMockCtx({ headers: { 'x-tenant-id': 'tenant-42' } });
    let nextCalled = false;
    await mw(okCtx, async () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);
    expect(validated.headers<{ 'x-tenant-id': string }>(okCtx)).toEqual({
      'x-tenant-id': 'tenant-42',
    });

    const badCtx = createMockCtx({ headers: { 'x-tenant-id': '' } });
    await expect(mw(badCtx, async () => {})).rejects.toBeInstanceOf(ValidationError);
  });

  it('infers body, query, params, and headers types in validatedHandler and forwards stage metadata', async () => {
    const bodySchema = z.object({ name: z.string().min(1), count: z.coerce.number().int() });
    const querySchema = z.object({ search: z.string().optional() });
    const paramsSchema = z.object({ id: z.string().min(1) });
    const headersSchema = z.object({ 'x-tenant-id': z.string().min(1) });

    const schemas = {
      body: bodySchema,
      query: querySchema,
      params: paramsSchema,
      headers: headersSchema,
    } satisfies RequestSchemas;

    type Inferred = InferValidated<typeof schemas>;
    expectTypeOf<Inferred>().toEqualTypeOf<{
      body: { name: string; count: number };
      query: { search?: string | undefined };
      params: { id: string };
      headers: { 'x-tenant-id': string };
    }>();

    let captured: unknown;
    const mw = validatedHandler(
      schemas,
      (ctx, input) => {
        expectTypeOf(input.body).toEqualTypeOf<{ name: string; count: number }>();
        expectTypeOf(input.query).toEqualTypeOf<{ search?: string | undefined }>();
        expectTypeOf(input.params).toEqualTypeOf<{ id: string }>();
        expectTypeOf(input.headers).toEqualTypeOf<{ 'x-tenant-id': string }>();
        captured = { input, stateValidated: ctx.state.validated };
      },
      { errorStatus: 422 }
    );

    expect(classifyStageEffects(mw)).toBe(StageEffects.VALIDATES_INPUT | StageEffects.READS_BODY);
    expect((mw as unknown as Record<symbol, unknown>)[ROUTE_METADATA]).toEqual({
      request: schemas,
    });

    const ctx = createMockCtx({
      body: { name: 'Ada', count: '7' },
      query: { search: 'math' },
      params: { id: 'u1' },
      headers: { 'x-tenant-id': 'sch-1' },
    });

    let nextCalled = false;
    await mw(ctx, async () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(false);
    expect(captured).toEqual({
      input: {
        body: { name: 'Ada', count: 7 },
        query: { search: 'math' },
        params: { id: 'u1' },
        headers: { 'x-tenant-id': 'sch-1' },
      },
      stateValidated: {
        body: { name: 'Ada', count: 7 },
        query: { search: 'math' },
        params: { id: 'u1' },
        headers: { 'x-tenant-id': 'sch-1' },
      },
    });

    const badCtx = createMockCtx({
      body: { name: '', count: 'bad' },
      params: { id: 'u1' },
      headers: { 'x-tenant-id': 'sch-1' },
    });
    await expect(mw(badCtx, async () => {})).rejects.toMatchObject({ status: 422 });
  });
});
