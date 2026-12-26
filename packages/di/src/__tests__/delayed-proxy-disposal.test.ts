import { describe, expect, it } from 'vitest';
import { CONTAINER, DIError, createContainer, delay, type Container } from '../index';

describe('delayed proxy scope disposal and trap parity', () => {
  it('throws DI_SCOPE_DISPOSED across all proxy traps after compiled request scope disposal', async () => {
    class NodeA {
      static readonly inject = [delay(() => NodeB)] as const;
      constructor(readonly b: NodeB) {}
    }
    class NodeB {
      static readonly inject = [NodeA] as const;
      value = 1;
      constructor(readonly a: NodeA) {}
      ping() {
        return this.value;
      }
    }

    const c = createContainer();
    c.register(NodeA, { useClass: NodeA }, { scope: 'request' });
    c.register(NodeB, { useClass: NodeB }, { scope: 'request' });

    const compiled = c.compile();
    const scope = compiled.createRequestScope();
    const a = compiled.resolveInRequest(NodeA, scope);

    expect(a.b.ping()).toBe(1);
    expect('value' in a.b).toBe(true);
    expect(Object.keys(a.b)).toContain('value');
    expect(Object.getOwnPropertyDescriptor(a.b, 'value')?.value).toBe(1);
    expect(Object.getPrototypeOf(a.b)).toBe(NodeB.prototype);
    expect(a.b.ping).toBe(a.b.ping);

    await compiled.disposeRequestScope(scope);

    const expectDisposed = (fn: () => unknown): void => {
      try {
        fn();
        expect.unreachable('expected DI_SCOPE_DISPOSED');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(DIError);
        expect((err as DIError).code).toBe('DI_SCOPE_DISPOSED');
      }
    };

    expectDisposed(() => a.b.value);
    expectDisposed(() => {
      a.b.value = 2;
    });
    expectDisposed(() => a.b.ping());
    expectDisposed(() => 'value' in a.b);
    expectDisposed(() => Object.keys(a.b));
    expectDisposed(() => Object.getOwnPropertyDescriptor(a.b, 'value'));
    expectDisposed(() => Object.getPrototypeOf(a.b));
  });

  it('throws DI_SCOPE_DISPOSED for uncompiled delayed proxy resolved via ScopedContainerView fallback after scope disposal', async () => {
    const SCOPED_VIEW = Symbol('SCOPED_VIEW');

    class LateA {
      static readonly inject = [delay(() => LateB)] as const;
      constructor(readonly b: LateB) {}
    }
    class LateB {
      value = 42;
      ping() {
        return this.value;
      }
    }

    const c = createContainer();
    c.register(
      SCOPED_VIEW,
      {
        inject: [CONTAINER],
        useFactory: (ctr) => ctr,
      },
      { scope: 'request' },
    );

    const compiled = c.compile();
    const scope = compiled.createRequestScope();
    const scopedView = compiled.resolveInRequest<Container>(SCOPED_VIEW, scope);

    // Register after compile so scopedView.resolve falls back to container.ts (uncompiled path).
    c.register(LateA, { useClass: LateA }, { scope: 'request' });
    c.register(LateB, { useClass: LateB }, { scope: 'request' });

    const a = scopedView.resolve(LateA);
    expect(a.b.ping()).toBe(42);
    expect(Object.keys(a.b)).toContain('value');
    expect(Object.getOwnPropertyDescriptor(a.b, 'value')?.value).toBe(42);
    expect(Object.getPrototypeOf(a.b)).toBe(LateB.prototype);

    await compiled.disposeRequestScope(scope);

    const expectDisposed = (fn: () => unknown): void => {
      try {
        fn();
        expect.unreachable('expected DI_SCOPE_DISPOSED');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(DIError);
        expect((err as DIError).code).toBe('DI_SCOPE_DISPOSED');
      }
    };

    expectDisposed(() => a.b.value);
    expectDisposed(() => {
      a.b.value = 99;
    });
    expectDisposed(() => a.b.ping());
    expectDisposed(() => 'value' in a.b);
    expectDisposed(() => Object.keys(a.b));
    expectDisposed(() => Object.getOwnPropertyDescriptor(a.b, 'value'));
    expectDisposed(() => Object.getPrototypeOf(a.b));
  });

  it('throws DI_SCOPE_DISPOSED when uncompiled child container is reset after resolving a delayed proxy', () => {
    class ChildA {
      static readonly inject = [delay(() => ChildB)] as const;
      constructor(readonly b: ChildB) {}
    }
    class ChildB {
      count = 7;
      read() {
        return this.count;
      }
    }

    const parent = createContainer();
    const child = parent.createChild();
    child.register(ChildA, { useClass: ChildA });
    child.register(ChildB, { useClass: ChildB });

    const a = child.resolve(ChildA);
    expect(a.b.read()).toBe(7);
    expect(Object.getPrototypeOf(a.b)).toBe(ChildB.prototype);
    expect(Object.keys(a.b)).toContain('count');

    child.reset();

    const expectDisposed = (fn: () => unknown): void => {
      try {
        fn();
        expect.unreachable('expected DI_SCOPE_DISPOSED');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(DIError);
        expect((err as DIError).code).toBe('DI_SCOPE_DISPOSED');
      }
    };

    expectDisposed(() => a.b.count);
    expectDisposed(() => {
      a.b.count = 8;
    });
    expectDisposed(() => a.b.read());
    expectDisposed(() => 'count' in a.b);
    expectDisposed(() => Object.keys(a.b));
    expectDisposed(() => Object.getOwnPropertyDescriptor(a.b, 'count'));
    expectDisposed(() => Object.getPrototypeOf(a.b));
  });

  it('does not poison a lazily instantiated singleton with a request scope when resolved via ScopedContainerView fallback', async () => {
    const SCOPED_VIEW = Symbol('SCOPED_VIEW');

    class LateSingletonDep {
      value = 42;
    }
    class LateSingleton {
      static readonly inject = [delay(() => LateSingletonDep)] as const;
      constructor(readonly dep: LateSingletonDep) {}
    }

    const c = createContainer();
    c.register(
      SCOPED_VIEW,
      {
        inject: [CONTAINER],
        useFactory: (ctr) => ctr,
      },
      { scope: 'request' },
    );

    const compiled = c.compile();
    c.register(LateSingletonDep, { useClass: LateSingletonDep }, { scope: 'singleton' });
    c.register(LateSingleton, { useClass: LateSingleton }, { scope: 'singleton' });

    const scope1 = compiled.createRequestScope();
    const view1 = compiled.resolveInRequest<Container>(SCOPED_VIEW, scope1);
    const s1 = view1.resolve(LateSingleton);
    expect(s1.dep.value).toBe(42);
    await compiled.disposeRequestScope(scope1);

    const scope2 = compiled.createRequestScope();
    const view2 = compiled.resolveInRequest<Container>(SCOPED_VIEW, scope2);
    const s2 = view2.resolve(LateSingleton);
    expect(s2).toBe(s1);
    expect(s2.dep.value).toBe(42);
    await compiled.disposeRequestScope(scope2);
  });

  it('refreshes a child delayed proxy when parent.clearInstances() invalidates a parent singleton', () => {
    let seq = 0;
    class ParentDep {
      readonly id = ++seq;
    }
    class ChildConsumer {
      static readonly inject = [delay(() => ParentDep)] as const;
      constructor(readonly dep: ParentDep) {}
    }

    const parent = createContainer();
    parent.register(ParentDep, { useClass: ParentDep }, { scope: 'singleton' });

    const child = parent.createChild();
    child.register(ChildConsumer, { useClass: ChildConsumer }, { scope: 'singleton' });

    const consumer = child.resolve(ChildConsumer);
    expect(consumer.dep.id).toBe(1);

    parent.clearInstances();
    const freshParent = parent.resolve(ParentDep);
    expect(freshParent.id).toBe(2);
    expect(consumer.dep.id).toBe(2);
  });
});
