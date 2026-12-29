import { describe, expect, it } from 'vitest';
import { ValidationError } from '@nextrush/errors';
import { BODY_READER } from '@nextrush/http-codec/symbols';
import { ROUTE_METADATA } from '@nextrush/stage-meta';
import type { StandardSchemaV1 } from '@nextrush/types';
import { validate, validated, createValidate } from '../validate.js';
import { catchErr, fake, mockCtx, tracker } from './_helpers.js';

describe('validate (body shorthand)', () => {
  it('overwrites ctx.body with the coerced value and calls next', async () => {
    const schema = fake<{ n: number }>(() => ({ value: { n: 42 } }));
    const ctx = mockCtx({ body: { n: '42' } });
    const t = tracker();
    await validate(schema)(ctx, t.next);
    expect(ctx.body).toEqual({ n: 42 });
    expect(t.called()).toBe(true);
  });

  it('throws ValidationError and does NOT call next when body is invalid', async () => {
    const schema = fake(() => ({ issues: [{ message: 'Required', path: ['name'] }] }));
    const ctx = mockCtx({ body: {} });
    const t = tracker();
    await expect(validate(schema)(ctx, t.next)).rejects.toBeInstanceOf(ValidationError);
    expect(t.called()).toBe(false);
  });

  it('leaves ctx.body untouched when validation fails', async () => {
    const original = { raw: true };
    const schema = fake(() => ({ issues: [{ message: 'bad' }] }));
    const ctx = mockCtx({ body: original });
    await catchErr(validate(schema)(ctx, tracker().next));
    expect(ctx.body).toBe(original);
  });
});

describe('validate (multi-target)', () => {
  it('validates params and query but leaves them unmodified', async () => {
    const params = fake(() => ({ value: { id: 123 } }));
    const query = fake(() => ({ value: { page: 2 } }));
    const ctx = mockCtx({ params: { id: '123' }, query: { page: '2' } });
    const t = tracker();
    await validate({ params, query })(ctx, t.next);
    expect(ctx.params).toEqual({ id: '123' });
    expect(ctx.query).toEqual({ page: '2' });
    expect(t.called()).toBe(true);
  });

  it('overwrites body but leaves query untouched', async () => {
    const body = fake(() => ({ value: { clean: true } }));
    const query = fake(() => ({ value: { page: 1 } }));
    const ctx = mockCtx({ body: { raw: 1 }, query: { page: '1' } });
    await validate({ body, query })(ctx, tracker().next);
    expect(ctx.body).toEqual({ clean: true });
    expect(ctx.query).toEqual({ page: '1' });
  });

  it('calls next and validates nothing for an empty spec', async () => {
    const ctx = mockCtx({ body: { x: 1 } });
    const t = tracker();
    await validate({})(ctx, t.next);
    expect(t.called()).toBe(true);
    expect(ctx.body).toEqual({ x: 1 });
  });
});

describe('validate() route metadata contribution', () => {
  it('attaches per-target schemas under ROUTE_METADATA, non-enumerably', () => {
    const body = fake(() => ({ value: {} }));
    const query = fake(() => ({ value: {} }));
    expect(Reflect.get(validate(body), ROUTE_METADATA)).toEqual({ request: { body } });
    expect(Reflect.get(validate({ body, query }), ROUTE_METADATA)).toEqual({ request: { body, query } });
    const mw = validate(body);
    expect(Object.getOwnPropertyDescriptor(mw, ROUTE_METADATA)?.enumerable).toBe(false);
    expect(typeof mw).toBe('function');
  });
});

describe('#69 — coerced query/params are exposed via validated()', () => {
  it.each([
    { target: 'query' as const, init: { query: { limit: '999' } }, value: { limit: 999 } },
    { target: 'params' as const, init: { params: { id: '42' } }, value: { id: 42 } },
  ])('exposes coerced $target while leaving the raw target untouched', async ({ target, init, value }) => {
    const ctx = mockCtx(init);
    const schema = fake(() => ({ value }));
    await validate({ [target]: schema })(ctx, tracker().next);
    expect(validated(ctx)[target]).toEqual(value);
    expect(ctx[target]).toEqual(target === 'query' ? { limit: '999' } : { id: '42' });
  });

  it('exposes body alongside query and params in one pass', async () => {
    const body = fake(() => ({ value: { name: 'ada' } }));
    const query = fake(() => ({ value: { page: 3 } }));
    const params = fake(() => ({ value: { id: 7 } }));
    const ctx = mockCtx({ body: { name: 'ada' }, query: { page: '3' }, params: { id: '7' } });

    await validate({ body, query, params })(ctx, tracker().next);

    expect(validated(ctx)).toEqual({ body: { name: 'ada' }, query: { page: 3 }, params: { id: 7 } });
  });

  it('omits targets that were not configured', async () => {
    const query = fake(() => ({ value: { page: 3 } }));
    const ctx = mockCtx({ query: { page: '3' } });

    await validate({ query })(ctx, tracker().next);

    const got = validated(ctx);
    expect(got.query).toEqual({ page: 3 });
    expect('body' in got).toBe(false);
    expect('params' in got).toBe(false);
  });

  it('returns an empty object when validate() never ran', () => {
    const ctx = mockCtx();
    expect(validated(ctx)).toEqual({});
  });
});

describe('#70 — errorStatus overrides the failure status', () => {
  it('defaults to 400', async () => {
    const schema = fake(() => ({ issues: [{ message: 'bad', path: ['x'] }] }));
    const err = await catchErr(validate(schema)(mockCtx({ body: {} }), tracker().next));
    expect(err.status).toBe(400);
    expect(err.code).toBe('VALIDATION_ERROR');
  });

  it('emits 422 when errorStatus is 422, keeping the VALIDATION_ERROR code', async () => {
    const schema = fake(() => ({ issues: [{ message: 'bad', path: ['x'] }] }));
    const err = await catchErr(
      validate(schema, { errorStatus: 422 })(mockCtx({ body: {} }), tracker().next)
    );
    expect(err.status).toBe(422);
    expect(err.code).toBe('VALIDATION_ERROR');
  });

  it('still aggregates issues across every target under a custom status', async () => {
    const badQuery = fake(() => ({ issues: [{ message: 'q bad', path: ['q'] }] }));
    const badParams = fake(() => ({ issues: [{ message: 'p bad', path: ['p'] }] }));
    const ctx = mockCtx({ query: {}, params: {} });

    const err = await catchErr(
      validate({ query: badQuery, params: badParams }, { errorStatus: 422 })(ctx, tracker().next)
    );

    expect(err.status).toBe(422);
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.issues).toEqual([
      { path: 'query.q', message: 'q bad' },
      { path: 'params.p', message: 'p bad' },
    ]);
  });

  it('preserves a __proto__ key in coerced values as an own property', async () => {
    const coerced = JSON.parse('{"__proto__":{"polluted":true},"x":1}') as Record<string, unknown>;
    const query = fake(() => ({ value: coerced }));
    const ctx = mockCtx({ query: {} });
    await validate({ query })(ctx, tracker().next);
    expect(Object.hasOwn(validated(ctx).query as object, '__proto__')).toBe(true);
    expect(JSON.stringify(validated(ctx).query)).toBe('{"__proto__":{"polluted":true},"x":1}');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});

describe('#70 — errorStatus is validated at construction', () => {
  const rejected = [0, -1, 200, 204, 302, 399, 400.5, 500, 999, NaN, Infinity, '422', {}, []];
  for (const value of rejected) {
    const label = typeof value === 'number' || typeof value === 'string' ? String(value) : JSON.stringify(value);
    it(`rejects errorStatus=${label}`, () => {
      expect(() => validate({ query: fake(() => ({ value: {} })) }, { errorStatus: value as number }))
        .toThrow(RangeError);
    });
  }

  it('accepts every valid 4xx status', async () => {
    for (const status of [400, 401, 403, 409, 418, 422, 429, 499]) {
      const accepted = validate({ query: fake(() => ({ value: {} })) }, { errorStatus: status });
      expect(typeof accepted).toBe('function');
      const bad = fake(() => ({ issues: [{ message: 'bad', path: ['x'] }] }));
      const err = await catchErr(
        validate({ query: bad }, { errorStatus: status })(mockCtx({ query: {} }), tracker().next)
      );
      expect(err.status).toBe(status);
      expect(err.code).toBe('VALIDATION_ERROR');
      expect(err.issues).toEqual([{ path: 'query.x', message: 'bad' }]);
    }
  });

  it('treats null and undefined as "use the default"', async () => {
    for (const errorStatus of [null, undefined] as const) {
      const bad = fake(() => ({ issues: [{ message: 'bad', path: ['x'] }] }));
      const err = await catchErr(
        validate({ query: bad }, { errorStatus: errorStatus as never })(
          mockCtx({ query: {} }),
          tracker().next
        )
      );
      expect(err.status).toBe(400);
      expect(err.code).toBe('VALIDATION_ERROR');
      expect(err.issues).toEqual([{ path: 'query.x', message: 'bad' }]);
    }
  });

  it('the rejection message names the accepted range', () => {
    expect(() => validate({}, { errorStatus: 500 })).toThrow(/between 400 and 499/);
  });
});

describe('#69 — stacking validate() on one route', () => {
  it('keeps the first call\'s coerced target when a second runs', async () => {
    const ctx = mockCtx({ params: { id: '7' }, query: { page: '3' } });
    const params = fake(() => ({ value: { id: 7 } }));
    const query = fake(() => ({ value: { page: 3 } }));

    await validate({ params })(ctx, tracker().next);
    await validate({ query })(ctx, tracker().next);

    expect(validated(ctx)).toEqual({ params: { id: 7 }, query: { page: 3 } });
  });

  it('a later target overwrites only its own key', async () => {
    const ctx = mockCtx({ query: { a: '1' } });
    const first = fake(() => ({ value: { a: 1, keep: true } }));
    const second = fake(() => ({ value: { a: 2 } }));

    await validate({ query: first })(ctx, tracker().next);
    await validate({ query: second })(ctx, tracker().next);

    expect(validated(ctx).query).toEqual({ a: 2 });
  });

  it('does not write state when the first call fails', async () => {
    const ctx = mockCtx({ params: {}, query: { page: '3' } });
    const badParams = fake(() => ({ issues: [{ message: 'bad', path: ['id'] }] }));
    const query = fake(() => ({ value: { page: 3 } }));

    await catchErr(validate({ params: badParams, query })(ctx, tracker().next));
    expect(ctx.state['validated']).toBeUndefined();
  });
});

describe('#69 — body schema without a body parser', () => {
  it('names the missing body parser instead of blaming the schema', async () => {
    const schema = fake(() => ({ value: {} }));
    const ctx = mockCtx({ body: undefined, headers: { 'content-length': '13' } });

    let err: unknown;
    try {
      await validate({ body: schema })(ctx, tracker().next);
      throw new Error('expected the middleware to throw');
    } catch (e) {
      err = e;
    }
    expect(err).not.toBeInstanceOf(ValidationError);
    expect((err as Error).message).toMatch(/body parser/i);
    expect((err as Error).message).toMatch(/bodyParser\(\)/);
  });

  it('a genuinely empty body still reports a schema error, not a parser error', async () => {
    const schema = fake(() => ({ issues: [{ message: 'Required', path: ['name'] }] }));
    const ctx = mockCtx({ body: undefined, headers: { 'content-length': '0' } });

    const err = await catchErr(validate({ body: schema })(ctx, tracker().next));
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).not.toMatch(/body parser/i);
  });
});

describe('validate() rejects silent-no-op mistakes at construction', () => {
  it('rejects unknown targets and non-schema values at construction', () => {
    const schema = fake(() => ({ value: {} }));
    expect(() => validate({ querys: schema } as never)).toThrow(TypeError);
    expect(() => validate({ querys: schema } as never)).toThrow(/unknown schema target/);
    expect(() => validate({ querys: schema, param: schema } as never)).toThrow(/"querys", "param"/);
    expect(() => validate({ user: schema } as never)).toThrow(/unknown schema target/);
    for (const spec of [{ query: {} }, { body: 'nope' }, { params: null }] as never[]) {
      expect(() => validate(spec)).toThrow(/not a Standard Schema/);
    }
    for (const bad of [null, undefined, 'schema'] as never[]) {
      expect(() => validate(bad)).toThrow(TypeError);
    }
  });

  it('still accepts an empty map as a documented pass-through', async () => {
    const ctx = mockCtx({ body: { x: 1 } });
    const t = tracker();
    await validate({})(ctx, t.next);
    expect(t.called()).toBe(true);
    expect(ctx.body).toEqual({ x: 1 });
  });

  it('still accepts all three valid targets', async () => {
    const body = fake(() => ({ value: { name: 'Ada' } }));
    const query = fake(() => ({ value: { page: 3 } }));
    const params = fake(() => ({ value: { id: 7 } }));
    const mw = validate({ body, query, params });
    expect(typeof mw).toBe('function');
    expect(Reflect.get(mw, ROUTE_METADATA)).toEqual({ request: { body, query, params } });
    const ctx = mockCtx({ body: { name: 'Ada' }, query: { page: '3' }, params: { id: '7' } });
    const t = tracker();
    await mw(ctx, t.next);
    expect(t.called()).toBe(true);
    expect(ctx.body).toEqual({ name: 'Ada' });
    expect(validated(ctx)).toEqual({
      body: { name: 'Ada' },
      query: { page: 3 },
      params: { id: 7 },
    });
  });

  it('still accepts the body shorthand', async () => {
    const schema = fake(() => ({ value: { n: 42 } }));
    const mw = validate(schema);
    expect(typeof mw).toBe('function');
    expect(Reflect.get(mw, ROUTE_METADATA)).toEqual({ request: { body: schema } });
    const ctx = mockCtx({ body: { n: '42' } });
    const t = tracker();
    await mw(ctx, t.next);
    expect(t.called()).toBe(true);
    expect(ctx.body).toEqual({ n: 42 });
    expect(validated.body(ctx)).toEqual({ n: 42 });
  });
});

describe('validated target helpers', () => {
  it('reads each coerced target directly and leaves the others undefined', async () => {
    const rows = [
      { target: 'query' as const, init: { query: { page: '3' } }, value: { page: 3 } },
      { target: 'params' as const, init: { params: { id: '42' } }, value: { id: 42 } },
      { target: 'body' as const, init: { body: { name: 'Ada' } }, value: { name: 'Ada' } },
    ];
    for (const row of rows) {
      const ctx = mockCtx(row.init);
      const schema = fake(() => ({ value: row.value }));
      const mw = row.target === 'body' ? validate(schema) : validate({ [row.target]: schema });
      await mw(ctx, tracker().next);
      const read = row.target === 'body' ? validated.body(ctx) : row.target === 'query' ? validated.query(ctx) : validated.params(ctx);
      expect(read).toEqual(row.value);
      for (const other of ['query', 'params', 'body'] as const) {
        if (other !== row.target) expect(validated[other](ctx)).toBeUndefined();
      }
    }
  });

  it('helpers return undefined when no validation ran', () => {
    const ctx = mockCtx({});
    expect(validated.query(ctx)).toBeUndefined();
    expect(validated.params(ctx)).toBeUndefined();
    expect(validated.body(ctx)).toBeUndefined();
  });
});

describe('createValidate() factory', () => {
  it.each([
    { factory: 422, route: undefined, want: 422 },
    { factory: 422, route: 400, want: 400 },
  ])('factory=$factory route=$route emits $want', async ({ factory, route, want }) => {
    const configured = createValidate({ errorStatus: factory });
    const schema = fake(() => ({ issues: [{ message: 'invalid', path: ['field'] }] }));
    const mw = route === undefined ? configured(schema) : configured(schema, { errorStatus: route });
    const err = await catchErr(mw(mockCtx({ body: {} }), tracker().next));
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.status).toBe(want);
    expect(err.code).toBe('VALIDATION_ERROR');
  });

  it('validates default errorStatus at factory creation', () => {
    expect(() => createValidate({ errorStatus: 302 })).toThrow(RangeError);
    expect(() => createValidate({ errorStatus: 500 })).toThrow(RangeError);
    expect(() => createValidate({ errorStatus: 422.5 })).toThrow(RangeError);
  });

  it('works with default empty options', async () => {
    const customValidate = createValidate();
    const schema = fake(() => ({ value: { ok: true } }));
    const ctx = mockCtx({ body: {} });
    const t = tracker();

    await customValidate(schema)(ctx, t.next);
    expect(t.called()).toBe(true);
  });

  it('attaches ROUTE_METADATA to middleware returned by configured validate', () => {
    const validate422 = createValidate({ errorStatus: 422 });
    const schema = fake(() => ({ value: { ok: true } }));
    const mw = validate422(schema);

    const meta = (mw as unknown as Record<symbol, unknown>)[ROUTE_METADATA];
    expect(meta).toEqual({
      request: { body: schema },
    });
  });

  it('works with multi-target schema maps in configured validate', async () => {
    const validate422 = createValidate({ errorStatus: 422 });
    const querySchema = fake(() => ({ value: { limit: 10 } }));
    const mw = validate422({ query: querySchema });

    const ctx = mockCtx({ query: { limit: '10' } });
    const t = tracker();
    await mw(ctx, t.next);

    expect(t.called()).toBe(true);
    expect(validated.query(ctx)).toEqual({ limit: 10 });
  });

  it('safely handles contexts without state property in validated()', () => {
    const bareCtx = {} as any;
    expect(validated(bareCtx)).toEqual({});
    expect(validated.query(bareCtx)).toBeUndefined();
    expect(validated.params(bareCtx)).toBeUndefined();
    expect(validated.body(bareCtx)).toBeUndefined();
  });

  it('safely initializes state when validate() runs on a context without state property', async () => {
    const querySchema = fake(() => ({ value: { page: 1 } }));
    const mw = validate({ query: querySchema });
    const bareCtx = { query: { page: '1' } } as any;
    const t = tracker();

    await mw(bareCtx, t.next);

    expect(t.called()).toBe(true);
    expect(bareCtx.state).toEqual({ validated: { query: { page: 1 } } });
    expect(validated.query(bareCtx)).toEqual({ page: 1 });
  });

  it('validates async query and params schemas cleanly after synchronous checks', async () => {
    const querySchema = fake(async (v) => ({ value: { q: String((v as Record<string, unknown>).q) } }));
    const paramsSchema = fake(async (v) => ({ value: { id: Number((v as Record<string, unknown>).id) } }));
    const mw = validate({
      body: fake((v) => ({ value: v })),
      query: querySchema,
      params: paramsSchema,
    });
    const ctx = mockCtx({ body: { ok: true }, query: { q: 'hi' }, params: { id: '42' } });
    const t = tracker();

    await mw(ctx, t.next);

    expect(t.called()).toBe(true);
    expect(validated(ctx)).toEqual({
      body: { ok: true },
      query: { q: 'hi' },
      params: { id: 42 },
    });
  });

  it('aggregates async query validation failures without invoking next', async () => {
    const mw = validate({
      query: fake(async () => ({ issues: [{ message: 'bad query', path: ['q'] }] })),
      params: fake(async () => ({ issues: [{ message: 'bad param', path: ['id'] }] })),
    });
    const ctx = mockCtx({ query: {}, params: {} });
    const t = tracker();

    await expect(mw(ctx, t.next)).rejects.toThrow(/query\.q: bad query; params\.id: bad param/);
    expect(t.called()).toBe(false);
  });

  it('preserves explicit custom ValidationError.message when remapping errorStatus to 422', async () => {
    const customSchema: StandardSchemaV1 = {
      '~standard': {
        version: 1,
        vendor: 'custom',
        validate: () => {
          throw new ValidationError([{ path: 'email', message: 'bad email' }], 'Checkout payload rejected', 400);
        },
      },
    };
    const mw = validate({ body: customSchema }, { errorStatus: 422 });
    const ctx = mockCtx({ body: { email: 'nope' } });
    const err = await catchErr(mw(ctx, tracker().next));
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).status).toBe(422);
    expect((err as ValidationError).message).toBe('Checkout payload rejected');
  });
});

describe('lazy BODY_READER integration (RFC-047)', () => {
  it('reads BODY_READER before accessing ctx.body when ctx.body getter throws until settled', async () => {
    let settled = false;
    let stored: unknown;
    const ctx = {
      query: {},
      params: {},
      state: {},
      get: () => undefined,
      [BODY_READER]: {
        async read<T = unknown>() {
          settled = true;
          stored = { name: 'Ada' };
          return stored as T;
        },
      },
      readBody: async <T = unknown>() => stored as T,
    } as Record<string | symbol, unknown>;

    Object.defineProperty(ctx, 'body', {
      configurable: true,
      enumerable: true,
      get() {
        if (!settled) throw new Error('BODY_NOT_READ');
        return stored;
      },
      set(v: unknown) {
        settled = true;
        stored = v;
      },
    });

    const schema = fake((v) => ({ value: v }));
    const t = tracker();
    await validate(schema)(ctx as never, t.next);
    expect(t.called()).toBe(true);
    expect(ctx['body']).toEqual({ name: 'Ada' });
  });
});

describe('seeded target-failure matrix (300 combos)', () => {
  it('next, body overwrite, validated state, and aggregated issues follow the independent oracle', async () => {
    let seed = 0x5eed1234;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const targets = ['body', 'query', 'params'] as const;
    for (let run = 0; run < 300; run++) {
      const fail = new Set(targets.filter(() => rnd() < 0.5));
      const use422 = run % 3 === 0;
      const schemaFor = (t: (typeof targets)[number]) =>
        fail.has(t)
          ? fake(() => ({ issues: [{ message: `bad ${t}`, path: [`${t}Field`] }] }))
          : fake(() => ({ value: { [`${t}Field`]: `${t}-value` } }));
      const spec = { body: schemaFor('body'), query: schemaFor('query'), params: schemaFor('params') };
      const originalBody = { raw: run };
      const ctx = mockCtx({ body: originalBody, query: { q: '1' }, params: { id: '9' } });
      const t = tracker();
      const mw = use422 ? validate(spec, { errorStatus: 422 }) : validate(spec);
      if (fail.size === 0) {
        await mw(ctx, t.next);
        expect(t.called()).toBe(true);
        expect(ctx.body).toEqual({ bodyField: 'body-value' });
        expect(validated(ctx)).toEqual({
          body: { bodyField: 'body-value' },
          query: { queryField: 'query-value' },
          params: { paramsField: 'params-value' },
        });
      } else {
        const err = await catchErr(mw(ctx, t.next));
        expect(t.called()).toBe(false);
        expect(err.status).toBe(use422 ? 422 : 400);
        expect(err.code).toBe('VALIDATION_ERROR');
        expect(err.issues).toEqual(
          targets.filter((x) => fail.has(x)).map((x) => ({ path: `${x}.${x}Field`, message: `bad ${x}` }))
        );
        expect(ctx.body).toBe(originalBody);
        expect(ctx.state['validated']).toBeUndefined();
      }
    }
  });
});
