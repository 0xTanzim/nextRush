import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import {
  CONTAINER,
  CircularDependencyError,
  createContainer,
  type CompiledRoutePlan,
  type Container,
} from '../index.js';
import { ResolutionChains } from '../thunk-compiler.js';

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

  it('rejects every re-entrant cycle length with a bounded number of factory calls', async () => {
    await fc.assert(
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

  it('throws CircularDependencyError when a compiled transient class resolves its own token through CONTAINER', () => {
    let calls = 0;
    class Service {
      static readonly inject = [CONTAINER] as const;
      constructor(readonly ctr: Container) {
        calls++;
        ctr.resolve(Service);
      }
    }
    const c = createContainer();
    c.register(Service, { useClass: Service }, { scope: 'transient' });
    const compiled = c.compile();
    const resolveService = compiled.getResolver(Service);

    const err = captureCycleError(() => resolveService());
    assert.equal(err.code, 'DI_CIRCULAR_DEPENDENCY');
    assert.deepEqual(err.cycle, ['Service', 'Service']);
    assert.ok(calls <= 3, `constructor calls must be bounded, got ${calls}`);
  });

  it('includes intermediate providers in compiled transient cycle paths through CONTAINER', () => {
    const c = createContainer();
    let calls = 0;
    c.register(
      'A',
      { useFactory: (b: unknown) => ({ b }), inject: ['B'] },
      { scope: 'transient' }
    );
    c.register(
      'B',
      {
        useFactory: (ctr: unknown) => {
          calls++;
          return (ctr as Container).resolve('A');
        },
        inject: [CONTAINER],
      },
      { scope: 'transient' }
    );

    const baseErr = captureCycleError(() => c.resolve('A'));
    const compiled = c.compile();
    const resolveA = compiled.getResolver('A');
    const compiledErr = captureCycleError(() => resolveA());

    assert.deepEqual(baseErr.cycle, [
      JSON.stringify('A'),
      JSON.stringify('B'),
      JSON.stringify('A'),
    ]);
    assert.deepEqual(compiledErr.cycle, baseErr.cycle);
    assert.equal(compiledErr.code, 'DI_CIRCULAR_DEPENDENCY');
    assert.ok(calls <= 4, `factory calls must be bounded, got ${calls}`);
  });

  it('allows a multi-provider factory to resolve its own token when a later value provider wins', () => {
    const c = createContainer();
    c.register(
      'plugin',
      {
        useFactory: (dep: unknown) => ({ source: 'factory', dep }),
        inject: ['plugin'],
      },
      { multi: true }
    );
    c.register('plugin', { useValue: { source: 'value' } }, { multi: true });

    assert.deepEqual(c.resolveAll('plugin'), [
      { source: 'factory', dep: { source: 'value' } },
      { source: 'value' },
    ]);
  });

  it('returns a cached singleton when resolveAll or bootstrap invokes its factory again', async () => {
    const c = createContainer();
    let calls = 0;
    const first = { source: 'first' };
    c.register('service', {
      useFactory: (ctr: unknown) => {
        calls++;
        if (calls === 1) return first;
        return (ctr as Container).resolve('service');
      },
      inject: [CONTAINER],
    });

    assert.equal(c.resolve('service'), first);
    assert.deepEqual(c.resolveAll('service'), [first]);
    await c.bootstrap();
    assert.equal(c.resolve('service'), first);
    assert.equal(calls, 3);
  });

  it('allows an independent resolveAsync while bootstrap awaits an async singleton', async () => {
    const c = createContainer();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    c.register('db', {
      useFactory: async () => {
        await gate;
        return { ready: true };
      },
    });

    const bootPromise = c.bootstrap();
    const concurrentPromise = c.resolveAsync('db');
    release();
    const [, db] = await Promise.all([bootPromise, concurrentPromise]);
    assert.deepEqual(db, { ready: true });
  });

  it('rejects every compiled transient class cycle length with bounded constructor calls', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 4 }), (length) => {
        const classes = Array.from({ length }, (_, i) => {
          const next = i + 1;
          return class Node {
            static readonly inject = [CONTAINER] as const;
            constructor(readonly ctr: Container) {
              if (next < length) {
                ctr.resolve(classes[next]!);
              } else {
                ctr.resolve(classes[0]!);
              }
            }
          };
        });
        const c = createContainer();
        for (const cls of classes) {
          c.register(cls, { useClass: cls }, { scope: 'transient' });
        }
        const compiled = c.compile();
        const resolveStart = compiled.getResolver(classes[0]!);
        const err = captureCycleError(() => resolveStart());
        assert.equal(err.code, 'DI_CIRCULAR_DEPENDENCY');
        assert.equal(err.cycle.length, length + 1);
      }),
      { numRuns: 10 }
    );
  });
});

type ScopeReadKind = 'factory' | 'class';

function buildScopeReadCase(kind: ScopeReadKind) {
  const c = createContainer();
  let viewB: Container | undefined;
  let calls = 0;
  let seen: unknown;

  if (kind === 'factory') {
    c.register(
      'capture',
      {
        useFactory: (ctr: unknown) => {
          viewB = ctr as Container;
          return {};
        },
        inject: [CONTAINER],
      },
      { scope: 'request' }
    );
    c.register(
      'worker',
      {
        useFactory: () => {
          calls++;
          if (calls === 1) return { source: 'B' };
          const target = viewB;
          assert.ok(target);
          seen = target.resolve('worker');
          return { source: 'A' };
        },
        inject: [CONTAINER],
      },
      { scope: 'request' }
    );
    return { c, capture: 'capture' as const, worker: 'worker' as const, calls: () => calls, seen: () => seen };
  }

  class Capture {
    static readonly inject = [CONTAINER] as const;
    constructor(ctr: Container) {
      viewB = ctr;
    }
  }
  class Worker {
    static readonly inject = [CONTAINER] as const;
    constructor() {
      calls++;
      if (calls > 1) {
        const target = viewB;
        assert.ok(target);
        seen = target.resolve(Worker);
      }
    }
  }
  c.register(Capture, { useClass: Capture }, { scope: 'request' });
  c.register(Worker, { useClass: Worker }, { scope: 'request' });
  return { c, capture: Capture, worker: Worker, calls: () => calls, seen: () => seen };
}

describe('@nextrush/di — request-scope isolation for the compiled guard', () => {
  for (const kind of ['factory', 'class'] as const) {
    it(`lets one request read another request's cached worker (${kind})`, () => {
      const testCase = buildScopeReadCase(kind);
      const compiled = testCase.c.compile();
      const scopeB = compiled.createRequestScope();
      const scopeA = compiled.createRequestScope();
      compiled.resolveInRequest(testCase.capture, scopeB);
      const workerB = compiled.resolveInRequest(testCase.worker, scopeB);
      compiled.resolveInRequest(testCase.worker, scopeA);
      assert.equal(testCase.seen(), workerB);
      assert.equal(testCase.calls(), 2);
    });

    it(`keeps the same request-scope isolation in route plans (${kind})`, () => {
      const testCase = buildScopeReadCase(kind);
      const compiled = testCase.c.compile();
      const plan = compiled.compileRoutePlan([testCase.capture, testCase.worker]);
      const slotsB = plan.createSlots();
      const slotsA = plan.createSlots();
      plan.getResolver(testCase.capture)(slotsB);
      const workerB = plan.getResolver(testCase.worker)(slotsB);
      plan.getResolver(testCase.worker)(slotsA);
      assert.equal(testCase.seen(), workerB);
      assert.equal(testCase.calls(), 2);
    });
  }
});


describe('@nextrush/di — resolution chain isolation and lazy tracking', () => {
  it('isolates disposal slots between standalone CONTAINER views', () => {
    const c = createContainer();
    const views: Container[] = [];
    c.register(
      'standalone',
      {
        useFactory: (ctr: unknown) => {
          views.push(ctr as Container);
          return { view: views.length };
        },
        inject: [CONTAINER],
      },
      { scope: 'transient' }
    );
    const compiled = c.compile();
    const resolveStandalone = compiled.getResolver('standalone');
    resolveStandalone();
    resolveStandalone();
    const slotsOf = (view: Container): unknown[] =>
      (view as unknown as { _slots: unknown[] })._slots;
    assert.notEqual(slotsOf(views[0]!), slotsOf(views[1]!));
  });

  it('does not allocate per-request resolution chains without CONTAINER usage', () => {
    const original = ResolutionChains.prototype.chainFor;
    let calls = 0;
    ResolutionChains.prototype.chainFor = function (slots: unknown) {
      calls++;
      return original.call(this, slots);
    };
    try {
      const c = createContainer();
      c.register('svc', { useFactory: () => ({ ok: true }) }, { scope: 'request' });
      const compiled = c.compile();
      const scopeA = compiled.createRequestScope();
      const scopeB = compiled.createRequestScope();
      compiled.resolveInRequest('svc', scopeA);
      compiled.resolveInRequest('svc', scopeB);
      assert.equal(calls, 0);
    } finally {
      ResolutionChains.prototype.chainFor = original;
    }
  });

  it('skips chain scope entry for mode-none plans only when the graph has no CONTAINER token', () => {
    const original = ResolutionChains.prototype.runInScope;
    let scopes = 0;
    ResolutionChains.prototype.runInScope = function <T>(fn: () => T): T {
      scopes++;
      return original.call(this, fn) as T;
    };
    try {
      class TransientController {}
      const c = createContainer();
      c.register(TransientController, { useClass: TransientController }, { scope: 'transient' });
      const plan = c.compile().compileRoutePlan([TransientController]);
      assert.equal(plan.mode, 'none');
      for (let i = 0; i < 10; i++) assert.ok(plan.getResolver(TransientController)());
      assert.equal(scopes, 0);

      class UnrelatedContainerConsumer {
        static readonly inject = [CONTAINER] as const;
        constructor(readonly ctr: Container) {}
      }
      const c2 = createContainer();
      c2.register(UnrelatedContainerConsumer, { useClass: UnrelatedContainerConsumer });
      c2.register(TransientController, { useClass: TransientController }, { scope: 'transient' });
      const plan2 = c2.compile().compileRoutePlan([TransientController]);
      assert.equal(plan2.mode, 'none');
      for (let i = 0; i < 10; i++) assert.ok(plan2.getResolver(TransientController)());
      assert.equal(scopes, 10);
    } finally {
      ResolutionChains.prototype.runInScope = original;
    }
  });

  it('isolates independent mode-none route plan invocations when CONTAINER is enabled on an unrelated provider', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 4 }), (depth) => {
        const c = createContainer();
        let remaining = depth;
        let calls = 0;
        let nested: unknown;
        const planRef: { current?: CompiledRoutePlan } = {};
        class UnrelatedContainerConsumer {
          static readonly inject = [CONTAINER] as const;
          constructor(readonly ctr: Container) {}
        }
        class TransientController {
          constructor() {
            calls++;
            if (remaining > 0) {
              remaining--;
              nested = planRef.current!.getResolver(TransientController)();
            }
          }
        }
        c.register(UnrelatedContainerConsumer, { useClass: UnrelatedContainerConsumer });
        c.register(TransientController, { useClass: TransientController }, { scope: 'transient' });
        const compiled = c.compile();
        const plan = compiled.compileRoutePlan([TransientController]);
        planRef.current = plan;
        assert.equal(plan.mode, 'none');
        const outer = plan.getResolver(TransientController)();
        assert.ok(outer);
        assert.ok(nested);
        assert.equal(calls, depth + 1);
      }),
      { numRuns: 20 }
    );
  });

  it('allows independent nested zero-slot tree route resolutions without a false cycle', () => {
    const c = createContainer();
    let nested: unknown;
    let serviceCalls = 0;
    let rootCalls = 0;
    const planRef: { current?: CompiledRoutePlan } = {};
    class Shared {
      readonly id = ++serviceCalls;
    }
    class Root {
      static readonly inject = ['shared'] as const;
      readonly shared: unknown;
      constructor(shared: unknown) {
        if (rootCalls++ === 0) {
          nested = planRef.current!.getResolver('root')();
        }
        this.shared = shared;
      }
    }
    c.register('shared', { useClass: Shared }, { scope: 'request' });
    c.register('root', { useClass: Root }, { scope: 'request' });
    const compiled = c.compile();
    const plan = compiled.compileRoutePlan(['root']);
    planRef.current = plan;
    assert.equal(plan.mode, 'tree');
    assert.equal(plan.slotCount, 0);
    const outer = plan.getResolver('root')();
    assert.ok(outer);
    assert.ok(nested);
    assert.equal(serviceCalls, 2);
  });
});
