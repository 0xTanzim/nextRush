import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { NextRushError } from '../base';
import { getErrorStatus, toError, unwrapErrorChain } from '../coerce';
import { toErrorEnvelope } from '../envelope';
import { toOperatorErrorRecord } from '../operator';

function oracleTopFrame(stack: string): string {
  const frame = stack.split('\n').find((line) => line.trimStart().startsWith('at '));
  return (frame ?? '').replace(/:\d+/g, '').trim();
}

function oracleFingerprint(name: string, code: string, status: number, stage: string, route: string, frame: string): string {
  const input = [name, code, String(status), stage, route, frame].join('|');
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

describe('@nextrush/errors invariants — property tests', () => {
  it('toOperatorErrorRecord fingerprint matches the regex oracle for arbitrary stacks and always terminates', async () => {
    const frameLine = fc
      .tuple(
        fc.constantFrom('at foo (', 'at node:', 'at C:\\src\\', 'at file:///', 'at async ', 'at '),
        fc.stringMatching(/^[a-zA-Z0-9/.:_-]*$/),
        fc.constantFrom(')', '', ':12:3', ':999')
      )
      .map(([a, b, c]) => `${a}${b}${c}`);
    const stack = fc
      .array(fc.oneof(frameLine, fc.string({ maxLength: 40 })), { maxLength: 4 })
      .map((lines) => ['Error: x', ...lines].join('\n'));

    await fc.assert(
      fc.property(stack, (value) => {
        const err = new NextRushError('x', { status: 500 });
        err.stack = value;
        const record = toOperatorErrorRecord(err, { stage: 'handler', routePattern: '/a' });
        expect(record.fingerprint).toBe(
          oracleFingerprint(err.name, err.code, err.status, 'handler', '/a', oracleTopFrame(value))
        );
      }),
      { numRuns: 500 }
    );
  });

  it('non-exposed envelopes never leak message, details, or cause text', async () => {
    await fc.assert(
      fc.property(
        fc.record({
          status: fc.integer({ min: 400, max: 599 }),
          expose: fc.option(fc.boolean(), { nil: undefined }),
          isProduction: fc.boolean(),
          secret: fc.stringMatching(/^[A-Z]{8}$/),
        }),
        ({ status, expose, isProduction, secret }) => {
          const err = new NextRushError(`boom ${secret}`, {
            status,
            ...(expose !== undefined ? { expose } : {}),
            details: { token: secret },
            cause: new Error(`cause ${secret}`),
          });
          const envelope = toErrorEnvelope(err, { isProduction });
          const effectiveExpose = expose ?? status < 500;
          const serialized = JSON.stringify(envelope);
          if (!effectiveExpose || (isProduction && status >= 500)) {
            expect(envelope.message).toBe('Internal Server Error');
            expect(envelope).not.toHaveProperty('details');
            expect(serialized).not.toContain(secret);
          } else {
            expect(serialized).toContain(secret);
          }
        }
      ),
      { numRuns: 500 }
    );
  });

  it('cause serialization terminates on cyclic and deep cause graphs', async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(0, 1, 2, 3, 4, 5),
        fc.string({ maxLength: 20 }),
        (shape, label) => {
          const a: Record<string, unknown> = { message: label || 'a' };
          const b: Record<string, unknown> = { message: 'b' };
          const c: Record<string, unknown> = { message: 'c' };
          if (shape === 0) a.cause = a;
          else if (shape === 1) { a.cause = b; b.cause = a; }
          else if (shape === 2) { a.cause = b; b.cause = c; c.cause = a; }
          else if (shape === 3) { let cur = a; for (let i = 0; i < 12; i++) { const n = { message: `n${i}` }; cur.cause = n; cur = n; } }
          else if (shape === 4) { a.suppressed = b; b.suppressed = a; }
          else { a.errors = [b, c]; b.cause = a; }

          const chain = unwrapErrorChain(a);
          expect(Array.isArray(chain)).toBe(true);
          for (const entry of chain) expect(typeof entry.message).toBe('string');

          const wrapped = new NextRushError('outer', { status: 400, cause: a });
          expect(JSON.stringify(wrapped.toJSON())).toContain('"outer"');
        }
      ),
      { numRuns: 500 }
    );
  });

  it('toError is total and getErrorStatus stays in range for arbitrary thrown values', async () => {
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error('trap get');
        },
        has() {
          throw new Error('trap has');
        },
      }
    );
    const throwingGetter = Object.defineProperty({}, 'message', {
      get() {
        throw new Error('trap getter');
      },
    });

    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 3 }), fc.anything(), (selector, generated) => {
        const value =
          selector === 0
            ? hostile
            : selector === 1
              ? throwingGetter
              : selector === 2
                ? Object.create(null)
                : generated;
        const err = toError(value);
        expect(err).toBeInstanceOf(Error);
        const status = getErrorStatus(err);
        expect(Number.isInteger(status)).toBe(true);
        expect(status).toBeGreaterThanOrEqual(400);
        expect(status).toBeLessThan(600);
      }),
      { numRuns: 500 }
    );
  });
});
