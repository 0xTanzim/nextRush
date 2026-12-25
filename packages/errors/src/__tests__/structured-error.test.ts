import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { NEXTRUSH_ERROR_BRAND } from '@nextrush/types';
import { describeThrown, toError } from '../coerce';
import { StructuredError } from '../structured';

const SEED = 0x4e525348;

describe('StructuredError', () => {
  it('sets schema, code, message, default status 500, optional cause, and NEXTRUSH_ERROR_BRAND', () => {
    const cause = new Error('root cause');
    const err = new StructuredError('TEST_ERR', 'something broke', { status: 422, cause });

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(StructuredError);
    expect(err.name).toBe('StructuredError');
    expect(err.schema).toBe('nextrush.error.v1');
    expect(err.code).toBe('TEST_ERR');
    expect(err.message).toBe('something broke');
    expect(err.status).toBe(422);
    expect(err.cause).toBe(cause);
    expect(err[NEXTRUSH_ERROR_BRAND]).toBe(true);
    expect(err.toJSON()).toEqual({
      schema: 'nextrush.error.v1',
      error: 'TEST_ERR',
      code: 'TEST_ERR',
      message: 'something broke',
      status: 422,
    });

    const defaults = new StructuredError('DEFAULT_ERR', 'default status');
    expect(defaults.status).toBe(500);
    expect('cause' in defaults).toBe(false);
  });

  it('preserves subclass name and instanceof chain', () => {
    class CustomDomainError extends StructuredError {
      constructor(code: string, message: string, options?: { readonly status?: number; readonly cause?: unknown }) {
        super(code, message, options);
        this.name = 'CustomDomainError';
      }
    }

    const err = new CustomDomainError('CUSTOM_FAIL', 'domain error', { status: 400 });
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(StructuredError);
    expect(err).toBeInstanceOf(CustomDomainError);
    expect(err.name).toBe('CustomDomainError');
    expect(err[NEXTRUSH_ERROR_BRAND]).toBe(true);
    expect(err.toJSON()).toEqual({
      schema: 'nextrush.error.v1',
      error: 'CUSTOM_FAIL',
      code: 'CUSTOM_FAIL',
      message: 'domain error',
      status: 400,
    });
  });
});

describe('canonical error coercion and thrown-value description', () => {
  it('passes Error instances through by identity', () => {
    const original = new Error('native');
    expect(toError(original)).toBe(original);
  });

  it('wraps primitives with a described message and the original value as cause', () => {
    const fromString = toError('boom');
    expect(fromString).toBeInstanceOf(Error);
    expect(fromString.message).toBe('boom');
    expect(fromString.cause).toBe('boom');

    const fromNumber = toError(42);
    expect(fromNumber.message).toBe('42');
    expect(fromNumber.cause).toBe(42);

    const fromNull = toError(null);
    expect(fromNull.message).toBe('null');
    expect(fromNull.cause).toBeNull();
  });

  it('preserves message, status, and code from plain objects and keeps the object as cause', () => {
    const thrown = { message: 'bad input', status: 422, code: 'E_INVALID' };
    const wrapped = toError(thrown) as Error & { status?: unknown; code?: unknown };
    expect(wrapped.message).toBe('bad input');
    expect(wrapped.status).toBe(422);
    expect(wrapped.code).toBe('E_INVALID');
    expect(wrapped.cause).toBe(thrown);
  });

  it('never throws on hostile getters, proxies, or unprintable values', () => {
    const hostile: Record<string, unknown> = {};
    for (const key of ['message', 'status', 'code']) {
      Object.defineProperty(hostile, key, {
        enumerable: true,
        get(): unknown {
          throw new Error(`boom ${key}`);
        },
      });
    }
    let wrapped: Error;
    expect(() => {
      wrapped = toError(hostile);
    }).not.toThrow();
    expect(wrapped!).toBeInstanceOf(Error);
    expect(wrapped!.cause).toBe(hostile);
    expect((wrapped! as Error & { status?: unknown }).status).toBeUndefined();
    expect((wrapped! as Error & { code?: unknown }).code).toBeUndefined();

    const proxy = new Proxy(
      {},
      {
        get(): unknown {
          throw new Error('proxy boom');
        },
      }
    );
    expect(() => toError(proxy)).not.toThrow();
    expect(toError(proxy)).toBeInstanceOf(Error);

    const nullProto: Record<string, unknown> = Object.create(null);
    expect(toError(nullProto)).toBeInstanceOf(Error);
    expect(toError(nullProto).cause).toBe(nullProto);
  });

  it('passes through an Error subclass whose message getter throws without reading it', () => {
    class HostileError extends Error {
      override get message(): string {
        throw new Error('message getter boom');
      }
    }
    const original = new HostileError('hidden');
    expect(toError(original)).toBe(original);
  });

  it('describeThrown never throws and stringifies adversarial values', async () => {
    await fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.integer(),
          fc.constant(null),
          fc.constant(undefined),
          fc.constant(Symbol('x')),
          fc.constant({
            toString() {
              throw new Error('boom');
            },
          }),
          fc.constant(
            new Proxy(
              {},
              {
                get() {
                  throw new Error('getter');
                },
              }
            )
          )
        ),
        (value) => {
          const described = describeThrown(value);
          expect(typeof described).toBe('string');
          if (value === '') {
            expect(described).toBe('');
            return;
          }
          expect(described.length).toBeGreaterThan(0);
        }
      ),
      { seed: SEED, numRuns: 100 }
    );
  });

  it('toError always returns Error and preserves Error identity', async () => {
    await fc.assert(
      fc.property(fc.string(), (message) => {
        const original = new Error(message);
        expect(toError(original)).toBe(original);
        const wrapped = toError(message);
        expect(wrapped).toBeInstanceOf(Error);
        expect(wrapped.message).toBe(message);
        expect(wrapped.cause).toBe(message);
      }),
      { seed: SEED, numRuns: 50 }
    );

    const withStatus = toError({ message: 'nope', status: 418, code: 'TEAPOT' });
    expect(withStatus).toBeInstanceOf(Error);
    expect((withStatus as Error & { status?: number; code?: string }).status).toBe(418);
    expect((withStatus as Error & { status?: number; code?: string }).code).toBe('TEAPOT');
  });
});
