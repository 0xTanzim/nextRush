import { describe, expect, it } from 'vitest';
import { toError } from '../index';

describe('canonical error coercion preserves structured metadata through the errors boundary', () => {
  it('preserves message, numeric status, string code, and object identity as cause', () => {
    const thrown = { message: 'bad input', status: 422, code: 'E_INVALID' };
    const wrapped = toError(thrown) as Error & { status?: unknown; code?: unknown };
    expect(wrapped.message).toBe('bad input');
    expect(wrapped.status).toBe(422);
    expect(wrapped.code).toBe('E_INVALID');
    expect(wrapped.cause).toBe(thrown);
  });

  it('keeps primitive throws as cause with a described message', () => {
    const fromString = toError('boom');
    expect(fromString.message).toBe('boom');
    expect(fromString.cause).toBe('boom');

    const fromNumber = toError(42);
    expect(fromNumber.message).toBe('42');
    expect(fromNumber.cause).toBe(42);

    const fromNull = toError(null);
    expect(fromNull.message).toBe('null');
    expect(fromNull.cause).toBeNull();
  });

  it('ignores a non-numeric status and a non-string code instead of copying them', () => {
    const thrown = { message: 'typed wrong', status: '418', code: 418 };
    const wrapped = toError(thrown) as Error & { status?: unknown; code?: unknown };
    expect(wrapped.message).toBe('typed wrong');
    expect(wrapped.status).toBeUndefined();
    expect(wrapped.code).toBeUndefined();
    expect(wrapped.cause).toBe(thrown);
  });

  it('falls back to a string description when the object carries no readable message', () => {
    const thrown = { reason: 'no message here' };
    const wrapped = toError(thrown);
    expect(wrapped.message).toBe('[object Object]');
    expect(wrapped.cause).toBe(thrown);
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
});
