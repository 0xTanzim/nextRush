import { describe, expect, it } from 'vitest';
import {
  BadRequestError,
  InternalServerError,
  NextRushError,
  describeThrown,
  toError,
  unwrapErrorChain,
} from '../index';

describe('AX diagnostic envelope & crash-proof error coercion', () => {
  it('describeThrown handles primitives, null-prototype objects, and throwing toString', () => {
    expect(describeThrown('plain string')).toBe('plain string');
    expect(describeThrown(42)).toBe('42');
    expect(describeThrown(null)).toBe('null');
    expect(describeThrown(Object.create(null))).toBe('Non-Error value thrown (not convertible to string)');

    const hostile = {
      toString(): string {
        throw new Error('boom toString');
      },
    };
    expect(describeThrown(hostile)).toBe('Non-Error value thrown (not convertible to string)');
  });

  it('toError coerces non-Error values without crashing on hostile getters', () => {
    const existing = new Error('real');
    expect(toError(existing)).toBe(existing);

    const fromNullProto = toError(Object.create(null));
    expect(fromNullProto).toBeInstanceOf(Error);
    expect(fromNullProto.message).toBe('Non-Error value thrown (not convertible to string)');

    const hostileProxy = new Proxy(
      {},
      {
        get(): unknown {
          throw new Error('proxy trap');
        },
      }
    );
    const fromProxy = toError(hostileProxy);
    expect(fromProxy).toBeInstanceOf(Error);
    expect(fromProxy.message).toBe('Non-Error value thrown (not convertible to string)');
  });

  it('unwrapErrorChain walks cause, SuppressedError, and AggregateError with depth <= 5 and cycle protection', () => {
    const root = new Error('root');
    const suppressed = new SuppressedError(new Error('outer'), root, 'both failed');
    const agg = new AggregateError([suppressed, new Error('sibling')], 'multi');
    const top = new Error('top', { cause: agg });

    const chain = unwrapErrorChain(top);
    expect(chain.length).toBeGreaterThanOrEqual(4);
    expect(chain[0]?.message).toBe('top');
    expect(chain.some((e) => e.message === 'multi' && e.relation === 'cause')).toBe(true);
    expect(chain.some((e) => e.message === 'both failed' && e.relation === 'aggregate')).toBe(true);
    expect(chain.some((e) => e.message === 'root' && e.relation === 'suppressed')).toBe(true);

    const cycA = new Error('a') as Error & { cause?: unknown };
    const cycB = new Error('b') as Error & { cause?: unknown };
    cycA.cause = cycB;
    cycB.cause = cycA;
    const cycChain = unwrapErrorChain(cycA);
    expect(cycChain.map((e) => e.message)).toEqual(['a', 'b']);

    let deep: Error = new Error('leaf');
    for (let i = 0; i < 10; i++) {
      deep = new Error(`lvl-${i}`, { cause: deep });
    }
    const bounded = unwrapErrorChain(deep);
    expect(bounded.length).toBeLessThanOrEqual(6);
  });

  it('NextRushError.toJSON emits schema nextrush.error.v1 and AX diagnostic fields when exposed', () => {
    const cause = new Error('upstream timeout');
    const err = new BadRequestError('Invalid token', {
      code: 'INVALID_TOKEN',
      fix: 'Pass a valid Bearer token in Authorization header',
      hint: 'Token expired 5m ago',
      severity: 'warn',
      retryable: false,
      docs: 'https://nextrush.dev/docs/errors/INVALID_TOKEN',
      traceId: 'trace-abc',
      requestId: 'req-123',
      cause,
    });

    const json = err.toJSON();
    expect(json).toMatchObject({
      schema: 'nextrush.error.v1',
      error: 'BadRequestError',
      code: 'INVALID_TOKEN',
      message: 'Invalid token',
      status: 400,
      fix: 'Pass a valid Bearer token in Authorization header',
      hint: 'Token expired 5m ago',
      severity: 'warn',
      retryable: false,
      docs: 'https://nextrush.dev/docs/errors/INVALID_TOKEN',
      traceId: 'trace-abc',
      requestId: 'req-123',
    });
    expect(Array.isArray(json.causeChain)).toBe(true);
    expect((json.causeChain as Array<{ message: string }>)[0]?.message).toBe('upstream timeout');
  });

  it('NextRushError.toJSON hides sensitive fix/hint/docs/causeChain on non-exposed 5xx errors', () => {
    const err = new InternalServerError('db password wrong', {
      fix: 'internal secret fix',
      hint: 'internal hint',
      docs: 'https://internal.example/runbook',
      severity: 'fatal',
      retryable: true,
      cause: new Error('secret pg error'),
    });

    const json = err.toJSON();
    expect(json.schema).toBe('nextrush.error.v1');
    expect(json.message).toBe('Internal Server Error');
    expect(json.fix).toBeUndefined();
    expect(json.hint).toBeUndefined();
    expect(json.docs).toBeUndefined();
    expect(json.causeChain).toBeUndefined();
    expect(json.severity).toBe('fatal');
    expect(json.retryable).toBe(true);
  });

  it('NextRushError.fromJSON round-trips AX diagnostic fields', () => {
    const original = new NextRushError('Rate limited', {
      status: 429,
      code: 'RATE_LIMITED',
      fix: 'Wait for Retry-After',
      hint: '100 req/min limit exceeded',
      severity: 'warn',
      retryable: true,
      docs: 'https://nextrush.dev/docs/rate-limit',
      traceId: 't-1',
      requestId: 'r-1',
    });
    const restored = NextRushError.fromJSON(original.toJSON());
    expect(restored.fix).toBe('Wait for Retry-After');
    expect(restored.hint).toBe('100 req/min limit exceeded');
    expect(restored.severity).toBe('warn');
    expect(restored.retryable).toBe(true);
    expect(restored.docs).toBe('https://nextrush.dev/docs/rate-limit');
  });
});
