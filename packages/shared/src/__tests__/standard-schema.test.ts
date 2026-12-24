import { describe, expect, it } from 'vitest';
import {
  freezeStandardSchemaWrapper,
  isStandardSchema,
  readStandardSchema,
  runStandardSchemaSyncOrAsync,
} from '../schema.js';

describe('Standard Schema V1 canonical detection and execution', () => {
  it('accepts callable ArkType-style schemas with own V1 data properties', () => {
    const schema = Object.assign((input: unknown) => input, {
      '~standard': {
        version: 1 as const,
        vendor: 'arktype',
        validate: (v: unknown) => ({ value: v }),
      },
    });

    expect(isStandardSchema(schema)).toBe(true);
    const snap = readStandardSchema(schema);
    expect(snap).toBeDefined();
    expect(snap?.vendor).toBe('arktype');
    expect(snap?.version).toBe(1);
  });

  it('accepts Zod v4-style lazy ~standard prototype getters in a single read without double invocation', () => {
    let getterCalls = 0;
    class NonMemoizingLazySchema {
      get '~standard'() {
        getterCalls += 1;
        return {
          version: 1 as const,
          vendor: 'zod',
          validate: (v: unknown) => ({ value: v }),
        };
      }
    }

    const instance = new NonMemoizingLazySchema();
    const snap = readStandardSchema(instance);
    expect(snap).toBeDefined();
    expect(snap?.vendor).toBe('zod');
    expect(snap?.version).toBe(1);
    expect(getterCalls).toBe(1);
  });

  it('rejects own ~standard getters without invoking them', () => {
    let ownGetterCalls = 0;
    const spoof = Object.defineProperty({}, '~standard', {
      get() {
        ownGetterCalls += 1;
        return {
          version: 1,
          vendor: 'spoof',
          validate: () => ({ value: 'ok' }),
        };
      },
    });

    expect(isStandardSchema(spoof)).toBe(false);
    expect(readStandardSchema(spoof)).toBeUndefined();
    expect(ownGetterCalls).toBe(0);
  });

  it('rejects non-conformant Standard Schema objects (missing version/vendor, array std, wrong version)', () => {
    expect(isStandardSchema({ '~standard': { validate: () => ({ value: 1 }) } })).toBe(false);
    expect(
      isStandardSchema({ '~standard': { version: 2, vendor: 'v2', validate: () => ({ value: 1 }) } }),
    ).toBe(false);
    expect(
      isStandardSchema({ '~standard': { version: 1, vendor: '', validate: () => ({ value: 1 }) } }),
    ).toBe(false);
    const arrayStd = Object.assign([], {
      version: 1,
      vendor: 'arr',
      validate: () => ({ value: 1 }),
    });
    expect(isStandardSchema({ '~standard': arrayStd })).toBe(false);
  });

  it('returns false safely when prototype ~standard getter throws or value is a hostile Proxy', () => {
    class ThrowingProtoSchema {
      get '~standard'() {
        throw new Error('hostile proto getter');
      }
    }
    const hostileProxy = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('hostile proxy');
        },
      },
    );

    expect(isStandardSchema(new ThrowingProtoSchema())).toBe(false);
    expect(isStandardSchema(hostileProxy)).toBe(false);
  });

  it('does not invoke a hostile validate getter', () => {
    let calls = 0;
    const standard = Object.defineProperty({ version: 1, vendor: 'bad' }, 'validate', {
      get() {
        calls += 1;
        throw new Error('getter must not run');
      },
    });

    expect(isStandardSchema({ '~standard': standard })).toBe(false);
    expect(calls).toBe(0);
  });

  it('executes sync, async/thenable, and handles malformed null results safely without double-reading ~standard', async () => {
    let reads = 0;
    class SingleReadSchema {
      get '~standard'() {
        reads += 1;
        return {
          version: 1 as const,
          vendor: 'effect',
          validate: (v: unknown) =>
            v === 'async'
              ? Promise.resolve({ value: 'resolved-async' })
              : v === 'bad'
                ? ({ issues: [{ message: 'nope', path: ['field'] }] } as const)
                : ({ value: `sync:${String(v)}` } as const),
        };
      }
    }

    const schema = new SingleReadSchema() as unknown as Parameters<typeof runStandardSchemaSyncOrAsync>[0];
    expect(
      runStandardSchemaSyncOrAsync(
        schema,
        'hello',
        (val) => val,
        () => 'err',
      ),
    ).toBe('sync:hello');
    expect(reads).toBe(1);

    const asyncOut = await runStandardSchemaSyncOrAsync(
      schema,
      'async',
      (val) => val,
      () => 'err',
    );
    expect(asyncOut).toBe('resolved-async');

    const malformed = {
      '~standard': {
        version: 1 as const,
        vendor: 'broken',
        validate: () => null as unknown as { value: unknown },
      },
    };
    const malformedResult = runStandardSchemaSyncOrAsync(
      malformed,
      {},
      () => 'ok',
      (issues) => issues,
    );
    expect(Array.isArray(malformedResult)).toBe(true);
  });

  it('freezeStandardSchemaWrapper returns a deeply frozen snapshot isolated from source mutations', () => {
    const source = {
      '~standard': {
        version: 1 as const,
        vendor: 'test',
        prefix: 'v1',
        validate(this: { prefix: string }, value: unknown) {
          return { value: `${this.prefix}:${String(value)}` };
        },
        jsonSchema: { type: 'object', nested: { ok: true } },
      },
    };
    const frozen = freezeStandardSchemaWrapper(source);
    expect(frozen).toBeDefined();
    expect(Object.isFrozen(frozen)).toBe(true);
    expect(Object.isFrozen(frozen!['~standard'])).toBe(true);
    expect(() => {
      (frozen!['~standard'] as { validate: unknown }).validate = () => ({ value: 'evil' });
    }).toThrow(TypeError);

    source['~standard'].validate = () => ({ value: 'poisoned' });
    expect(frozen!['~standard'].validate('ok')).toEqual({ value: 'v1:ok' });
    expect(Object.isFrozen(source)).toBe(false);
  });

  it('freezes shared-ref and cyclic jsonSchema without leaking live refs, preserves StandardJSONSchemaV1 converters, and freezes validate', () => {
    const sharedDef = { type: 'string', meta: { note: 'v1' } };
    const cyclic: Record<string, unknown> = { type: 'object' };
    cyclic.self = cyclic;
    const converter = {
      tag: 'json-v1',
      input(this: { tag: string }, opts: { target: string }) {
        return { kind: 'input', tag: this.tag, target: opts.target };
      },
      output(this: { tag: string }, opts: { target: string }) {
        return { kind: 'output', tag: this.tag, target: opts.target };
      },
    };
    const source = {
      '~standard': {
        version: 1 as const,
        vendor: 'test-json',
        validate: (v: unknown) => ({ value: v }),
        jsonSchema: {
          a: sharedDef,
          b: sharedDef,
          cyclic,
          ...converter,
        },
      },
    };
    const frozen = freezeStandardSchemaWrapper(source)!;
    const std = frozen['~standard'] as unknown as {
      validate: ((v: unknown) => unknown) & { extra?: string };
      jsonSchema: {
        a: { meta: { note: string } };
        b: { meta: { note: string } };
        cyclic: Record<string, unknown>;
        input: (opts: { target: string }) => unknown;
        output: (opts: { target: string }) => unknown;
      };
    };

    expect(Object.isFrozen(std.validate)).toBe(true);
    expect(() => {
      std.validate.extra = 'x';
    }).toThrow(TypeError);

    expect(std.jsonSchema.a).toBe(std.jsonSchema.b);
    expect(Object.isFrozen(std.jsonSchema.a)).toBe(true);
    expect(Object.isFrozen(std.jsonSchema.a.meta)).toBe(true);
    sharedDef.meta.note = 'mutated';
    expect(std.jsonSchema.a.meta.note).toBe('v1');

    expect(std.jsonSchema.cyclic.self).toBe(std.jsonSchema.cyclic);
    expect(Object.isFrozen(std.jsonSchema.cyclic)).toBe(true);
    cyclic.extra = 'mutated';
    expect('extra' in std.jsonSchema.cyclic).toBe(false);

    expect(typeof std.jsonSchema.input).toBe('function');
    expect(typeof std.jsonSchema.output).toBe('function');
    expect(Object.isFrozen(std.jsonSchema.input)).toBe(true);
    expect(Object.isFrozen(std.jsonSchema.output)).toBe(true);
    expect(std.jsonSchema.input({ target: 'draft-2020-12' })).toEqual({
      kind: 'input',
      tag: 'json-v1',
      target: 'draft-2020-12',
    });
    expect(std.jsonSchema.output({ target: 'openapi-3.0' })).toEqual({
      kind: 'output',
      tag: 'json-v1',
      target: 'openapi-3.0',
    });
  });
});
