import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { CONTAINER, CircularDependencyError, createContainer, type Container } from '../index.js';

const captureCycleError = (fn: () => unknown): CircularDependencyError => {
  try {
    fn();
  } catch (err) {
    assert.ok(
      err instanceof CircularDependencyError,
      `expected CircularDependencyError, got ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`
    );
    return err;
  }
  assert.fail('expected a CircularDependencyError');
};

describe('@nextrush/di — re-entrant CONTAINER resolution cycle detection', () => {
  it('throws CircularDependencyError when a factory resolves its own token through CONTAINER', () => {
    const c = createContainer();
    let calls = 0;
    c.register('A', {
      useFactory: (ctr: unknown) => {
        calls++;
        return (ctr as Container).resolve('A');
      },
      inject: [CONTAINER],
    });

    const err = captureCycleError(() => c.resolve('A'));
    assert.equal(err.code, 'DI_CIRCULAR_DEPENDENCY');
    assert.deepEqual(err.cycle, [JSON.stringify('A'), JSON.stringify('A')]);
    assert.ok(calls <= 2, `factory calls must be bounded before the cycle throws, got ${calls}`);
  });

  it('throws CircularDependencyError for a mutual cycle that re-enters through CONTAINER', () => {
    const c = createContainer();
    let calls = 0;
    c.register('A', {
      useFactory: (ctr: unknown) => {
        calls++;
        return (ctr as Container).resolve('B');
      },
      inject: [CONTAINER],
    });
    c.register('B', {
      useFactory: (ctr: unknown) => {
        calls++;
        return (ctr as Container).resolve('A');
      },
      inject: [CONTAINER],
    });

    const err = captureCycleError(() => c.resolve('A'));
    assert.deepEqual(err.cycle, [JSON.stringify('A'), JSON.stringify('B'), JSON.stringify('A')]);
    assert.ok(calls <= 3, `factory calls must be bounded, got ${calls}`);
  });

  it('rejects a CONTAINER self-cycle during bootstrap() without overflowing the stack', async () => {
    const c = createContainer();
    let calls = 0;
    c.register('A', {
      useFactory: (ctr: unknown) => {
        calls++;
        return (ctr as Container).resolve('A');
      },
      inject: [CONTAINER],
    });

    await assert.rejects(
      c.bootstrap(),
      (err: unknown) =>
        err instanceof CircularDependencyError && err.code === 'DI_CIRCULAR_DEPENDENCY'
    );
    assert.ok(calls <= 2, `factory calls must be bounded, got ${calls}`);
  });

  it('keeps the compiled singleton path in parity for CONTAINER self-resolution', () => {
    const c = createContainer();
    let calls = 0;
    c.register('A', {
      useFactory: (ctr: unknown) => {
        calls++;
        return (ctr as Container).resolve('A');
      },
      inject: [CONTAINER],
    });

    captureCycleError(() => c.compile());
    assert.ok(calls <= 3, `factory calls must be bounded, got ${calls}`);
  });

  it('keeps compiled transient resolution in parity for CONTAINER self-resolution', () => {
    const c = createContainer();
    let calls = 0;
    c.register(
      'A',
      {
        useFactory: (ctr: unknown) => {
          calls++;
          return (ctr as Container).resolve('A');
        },
        inject: [CONTAINER],
      },
      { scope: 'transient' }
    );
    const compiled = c.compile();
    const resolveA = compiled.getResolver('A');

    const err = captureCycleError(() => resolveA());
    assert.deepEqual(err.cycle, [JSON.stringify('A'), JSON.stringify('A')]);
    assert.ok(calls <= 3, `factory calls must stay bounded for the compiled view, got ${calls}`);
  });

  it('keeps compiled request-scoped resolution in parity for CONTAINER self-resolution', () => {
    const c = createContainer();
    let calls = 0;
    c.register(
      'A',
      {
        useFactory: (ctr: unknown) => {
          calls++;
          return (ctr as Container).resolve('A');
        },
        inject: [CONTAINER],
      },
      { scope: 'request' }
    );
    const compiled = c.compile();
    const scope = compiled.createRequestScope();

    const err = captureCycleError(() => compiled.resolveInRequest('A', scope));
    assert.deepEqual(err.cycle, [JSON.stringify('A'), JSON.stringify('A')]);
    assert.ok(calls <= 2, `factory calls must be bounded, got ${calls}`);
  });

  it('rejects every re-entrant cycle length with a bounded number of factory calls', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 0, max: 7 }),
        (length, startSeed) => {
          const tokens = Array.from({ length }, (_, i) => `CYCLE_${i}`);
          const c = createContainer();
          let calls = 0;
          for (let i = 0; i < length; i++) {
            const next = tokens[(i + 1) % length]!;
            c.register(tokens[i]!, {
              useFactory: (ctr: unknown) => {
                calls++;
                return (ctr as Container).resolve(next);
              },
              inject: [CONTAINER],
            });
          }
          const start = tokens[startSeed % length]!;
          const err = captureCycleError(() => c.resolve(start));
          assert.equal(err.cycle.length, length + 1);
          assert.equal(err.cycle[0], JSON.stringify(start));
          assert.equal(err.cycle[length], JSON.stringify(start));
          assert.ok(calls <= length + 1, `calls ${calls} exceeded bounded cycle work`);
        }
      ),
      { numRuns: 50 }
    );
  });
});
