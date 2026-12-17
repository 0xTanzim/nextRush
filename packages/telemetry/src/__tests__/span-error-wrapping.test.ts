import { describe, expect, it } from 'vitest';
import { toSpanError, unwrapErrorChain } from '../core/span-record';

describe('span error wrapping preserves name, statusCode, and nested cause', () => {
  it('keeps the custom name, statusCode fallback, and nested cause from a structured throw', () => {
    const inner = new Error('inner root');
    const thrown = { name: 'CustomFault', message: 'span fail', statusCode: 503, cause: inner };
    const wrapped = toSpanError(thrown) as Error & { status?: unknown; code?: unknown };
    expect(wrapped).toBeInstanceOf(Error);
    expect(wrapped.name).toBe('CustomFault');
    expect(wrapped.message).toBe('span fail');
    expect(wrapped.status).toBe(503);
    expect(wrapped.cause).toBe(inner);
  });

  it('prefers an explicit status over statusCode when both are present', () => {
    const wrapped = toSpanError({ message: 'both', status: 418, statusCode: 503 }) as Error & {
      status?: unknown;
    };
    expect(wrapped.status).toBe(418);
  });

  it('describes primitive throws with their runtime type name', () => {
    const fromString = toSpanError('boom');
    expect(fromString.name).toBe('string');
    expect(fromString.message).toBe('boom');

    const fromNumber = toSpanError(42);
    expect(fromNumber.name).toBe('number');
    expect(fromNumber.message).toBe('42');
  });

  it('passes Error instances through by identity without rewriting name or cause', () => {
    const inner = new Error('root');
    const original = new Error('outer', { cause: inner });
    const wrapped = toSpanError(original);
    expect(wrapped).toBe(original);
    expect(wrapped.cause).toBe(inner);
  });

  it('never throws on hostile message getters while wrapping', () => {
    const hostile: Record<string, unknown> = {};
    Object.defineProperty(hostile, 'message', {
      enumerable: true,
      get(): unknown {
        throw new Error('getter boom');
      },
    });
    let wrapped: Error | undefined;
    expect(() => {
      wrapped = toSpanError(hostile);
    }).not.toThrow();
    expect(wrapped).toBeInstanceOf(Error);
  });

  it('never throws on hostile cause, suppressed, errors, or error getters in toError and unwrapErrorChain', () => {
    const hostile: Record<string, unknown> = { name: 'HostileObj' };
    for (const key of ['cause', 'suppressed', 'errors', 'error']) {
      Object.defineProperty(hostile, key, {
        enumerable: true,
        get(): unknown {
          throw new Error(`${key} boom`);
        },
      });
    }
    expect(() => toSpanError(hostile)).not.toThrow();
    expect(() => unwrapErrorChain(hostile)).not.toThrow();
  });
});
