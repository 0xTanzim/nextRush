import { describe, expect, expectTypeOf, it } from 'vitest';
import { type } from 'arktype';
import { errorHandler, ValidationError } from '@nextrush/errors';
import { isStandardSchema, readStandardSchema } from '@nextrush/schema';
import type { Context, Middleware, StandardSchemaV1 } from '@nextrush/types';
import { validate, validated } from '../validate.js';

function runPipeline(
  middlewares: readonly Middleware[],
  ctx: Context,
): Promise<void> {
  let index = 0;
  const dispatch = (): Promise<void> => {
    const mw = middlewares[index++];
    if (mw === undefined) return Promise.resolve();
    return Promise.resolve(mw(ctx, dispatch));
  };
  return dispatch();
}

function makeHttpCtx(input: {
  body?: unknown;
  query?: Record<string, unknown>;
  params?: Record<string, unknown>;
}) {
  let status = 200;
  let responded = false;
  let jsonBody: unknown;
  const ctx = {
    method: 'POST',
    path: '/students/42',
    url: '/students/42',
    get status() {
      return status;
    },
    set status(next: number) {
      status = next;
    },
    get responded() {
      return responded;
    },
    body: input.body,
    query: input.query ?? {},
    params: input.params ?? {},
    state: {} as Record<string, unknown>,
    get: () => undefined,
    set: () => undefined,
    readBody: async () => input.body,
    json(payload: unknown, code?: number) {
      if (code !== undefined) status = code;
      jsonBody = payload;
      responded = true;
    },
  } as unknown as Context;
  return {
    ctx,
    getStatus: () => status,
    getJson: () => jsonBody as Record<string, unknown>,
  };
}

describe('Real ArkType 3.x Standard Schema conformance', () => {
  it('validates body, query, and params with .pipe() and .narrow() with zero unsafe casts', async () => {
    const bodySchema = type({
      name: type('string > 0').pipe((s) => s.trim()),
      email: 'string.email',
    }).narrow((data, ctx) => {
      if (data.name.length < 2) {
        return ctx.reject({ expected: 'name length >= 2', path: ['name'] });
      }
      return true;
    });
    const querySchema = type({
      page: type('string.numeric.parse').pipe((n) => n),
    });
    const paramsSchema = type({
      id: 'string > 0',
    });

    expectTypeOf(bodySchema).toExtend<StandardSchemaV1>();
    expect(isStandardSchema(bodySchema)).toBe(true);
    expect(readStandardSchema(bodySchema)?.vendor).toBe('arktype');

    const mw = validate({ body: bodySchema, query: querySchema, params: paramsSchema });
    const { ctx } = makeHttpCtx({
      body: { name: '  Ada  ', email: 'ada@example.com' },
      query: { page: '3' },
      params: { id: '42' },
    });

    await mw(ctx, async () => undefined);

    expect(validated(ctx).body).toEqual({ name: 'Ada', email: 'ada@example.com' });
    expect(validated(ctx).query).toEqual({ page: 3 });
    expect(validated(ctx).params).toEqual({ id: '42' });
  });

  it('rejects invalid multi-target ArkType payloads with 422 and readable issue-derived message', async () => {
    const bodySchema = type({
      email: 'string.email',
    });
    const querySchema = type({
      page: 'string.numeric.parse',
    });
    const paramsSchema = type({
      id: 'string > 0',
    });

    const { ctx, getStatus, getJson } = makeHttpCtx({
      body: { email: 'not-an-email' },
      query: { page: 'abc' },
      params: { id: '' },
    });

    await runPipeline(
      [
        errorHandler({ validationErrorStatus: 422 }),
        validate({ body: bodySchema, query: querySchema, params: paramsSchema }),
      ],
      ctx,
    );

    expect(getStatus()).toBe(422);
    const payload = getJson();
    expect(payload.schema).toBe('nextrush.error.v1');
    expect(payload.code).toBe('VALIDATION_ERROR');
    expect(payload.status).toBe(422);
    expect(typeof payload.message).toBe('string');
    expect(payload.message).not.toBe('Validation failed');
    expect(payload.message).toContain('body.email');
    expect(payload.message).toContain('query.page');
    expect(payload.message).toContain('params.id');
    expect(Array.isArray(payload.issues)).toBe(true);
    expect((payload.issues as unknown[]).length).toBeGreaterThanOrEqual(3);
  });

  it('preserves ValidationError message when errorStatus overrides 400 to 422 directly on validate()', async () => {
    const schema = type({ name: 'string > 2' });
    const mw = validate({ body: schema }, { errorStatus: 422 });
    const { ctx } = makeHttpCtx({ body: { name: 'a' } });

    let caught: unknown;
    try {
      await mw(ctx, async () => undefined);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ValidationError);
    const ve = caught as ValidationError;
    expect(ve.status).toBe(422);
    expect(ve.message).not.toBe('Validation failed');
    expect(ve.message).toContain('body.name');
  });
});
