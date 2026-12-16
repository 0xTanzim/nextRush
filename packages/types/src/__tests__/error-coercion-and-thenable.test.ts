import { describe, expect, it } from 'vitest';
import {
  CAUGHT_ERROR_KEY,
  isThenable,
  ROUTER_DIRECT_DISPATCH,
  TELEMETRY_CARRIER_KEY,
  TIMED_OUT_KEY,
  toError,
  TRY_SKIP_UNCOMPRESSED,
} from '../index';

describe('thenable detection accepts promises and thenables without throwing on hostile access', () => {
  it('detects native promises, plain thenables, and functions carrying a then method', () => {
    expect(isThenable(Promise.resolve(1))).toBe(true);
    expect(isThenable({ then: () => undefined })).toBe(true);
    const fnThenable = Object.assign(() => undefined, { then: () => undefined });
    expect(isThenable(fnThenable)).toBe(true);
  });

  it('rejects null, primitives, plain objects, and non-function then properties', () => {
    expect(isThenable(null)).toBe(false);
    expect(isThenable(undefined)).toBe(false);
    expect(isThenable(0)).toBe(false);
    expect(isThenable('')).toBe(false);
    expect(isThenable(true)).toBe(false);
    expect(isThenable({})).toBe(false);
    expect(isThenable({ then: 1 })).toBe(false);
    expect(isThenable({ then: null })).toBe(false);
    expect(isThenable(() => undefined)).toBe(false);
  });

  it('reads the then property exactly once and never throws when the getter throws', () => {
    let reads = 0;
    const counting = {
      get then() {
        reads++;
        return () => undefined;
      },
    };
    expect(isThenable(counting)).toBe(true);
    expect(reads).toBe(1);

    const hostile = {
      get then(): unknown {
        throw new Error('getter boom');
      },
    };
    expect(() => isThenable(hostile)).not.toThrow();
    expect(isThenable(hostile)).toBe(false);
  });
});

describe('canonical error coercion preserves structured metadata and survives hostile values', () => {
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
      },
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
});

describe('shared protocol symbols resolve to one global identity across packages', () => {
  it('exposes stable Symbol.for identities for timeout, caught-error, compression-skip, direct-dispatch, and telemetry carrier keys', () => {
    expect(TIMED_OUT_KEY).toBe(Symbol.for('nr.timedOut'));
    expect(CAUGHT_ERROR_KEY).toBe(Symbol.for('nr.caughtError'));
    expect(TRY_SKIP_UNCOMPRESSED).toBe(Symbol.for('nr.skipZ'));
    expect(ROUTER_DIRECT_DISPATCH).toBe(Symbol.for('nextrush.directRouterDispatch'));
    expect(TELEMETRY_CARRIER_KEY).toBe(Symbol.for('nr.telemetryCarrier'));
  });
});
