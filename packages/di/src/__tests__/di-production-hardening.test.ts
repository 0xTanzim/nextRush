import { describe, expect, it } from 'vitest';
import {
  CircularDependencyError,
  DependencyResolutionError,
  InvalidProviderError,
  MissingDependencyMetadataError,
  ModuleVisibilityError,
  Service,
  TeardownTimeoutError,
  createContainer,
  formatToken,
  readDependencies,
} from '../index.js';
import { runInitHooks, runShutdownHooks } from '../lifecycle.js';
import type { InstanceDecoratorMeta } from '../index.js';

describe('@nextrush/di production hardening', () => {
  it('instruments class, factory and value providers with exact instanceVisitor metadata', () => {
    class Repo {
      readonly tag = 'repo';
    }
    const FACTORY = Symbol('FACTORY');
    const VALUE = Symbol('VALUE');
    const seen: InstanceDecoratorMeta[] = [];

    const c = createContainer();
    c.register(Repo, { useClass: Repo });
    c.register(FACTORY, { inject: [Repo], useFactory: (repo: Repo) => ({ repo }) });
    c.register(VALUE, { useValue: Object.freeze({ tag: 'value' }) });

    const compiled = c.compile({
      instanceVisitor: {
        visit<T>(instance: T, meta: InstanceDecoratorMeta): T {
          seen.push(meta);
          return instance;
        },
      },
    });

    const repo = compiled.getSingleton(Repo);
    const factory = compiled.getSingleton<{ repo: Repo }>(FACTORY);
    expect(repo).toBeInstanceOf(Repo);
    expect(factory.repo).toBe(repo);
    expect(compiled.getSingleton<{ tag: string }>(VALUE).tag).toBe('value');

    expect(seen).toHaveLength(3);
    const byKind = new Map(seen.map((meta) => [meta.providerKind, meta]));
    expect(byKind.get('class')).toMatchObject({ token: Repo, scope: 'singleton', target: Repo });
    expect(byKind.get('factory')).toMatchObject({ token: FACTORY, scope: 'singleton' });
    expect('target' in byKind.get('factory')!).toBe(false);
    expect(byKind.get('value')).toMatchObject({ token: VALUE, scope: 'singleton' });
    expect('target' in byKind.get('value')!).toBe(false);
  });

  it('honours instanceVisitor.match so excluded providers are never instrumented', () => {
    class OnlyClass {
      readonly tag = 'only';
    }
    const SKIP = Symbol('SKIP');
    const visited: string[] = [];

    const c = createContainer();
    c.register(OnlyClass, { useClass: OnlyClass });
    c.register(SKIP, { useValue: 1 });

    c.compile({
      instanceVisitor: {
        match: (meta) => meta.providerKind !== 'value',
        visit<T>(instance: T, meta: InstanceDecoratorMeta): T {
          visited.push(meta.providerKind);
          return instance;
        },
      },
    });

    expect(visited.sort()).toEqual(['class']);
  });

  it('instruments request-scoped providers through the compiled route plan', async () => {
    @Service({ scope: 'request' })
    class RequestTrace {
      readonly tag = 'request-trace';
    }

    const c = createContainer();
    c.register(RequestTrace, { useClass: RequestTrace });
    const seen: InstanceDecoratorMeta[] = [];
    const compiled = c.compile({
      instanceVisitor: {
        visit<T>(instance: T, meta: InstanceDecoratorMeta): T {
          seen.push(meta);
          return instance;
        },
      },
    });

    const plan = compiled.compileRoutePlan([RequestTrace]);
    const slots = plan.createSlots();
    const instance = plan.getResolver(RequestTrace)(slots);

    expect(instance).toBeInstanceOf(RequestTrace);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ token: RequestTrace, scope: 'request', providerKind: 'class' });
    await plan.disposeSlots(slots);
  });

  it('treats hostile token names as opaque map keys without prototype pollution', () => {
    const names = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty'];
    const c = createContainer();
    for (const name of names) {
      c.register(name, { useValue: `value:${name}` });
    }
    const marker = '__nextrushPolluted';
    const compiled = c.compile();

    for (const name of names) {
      expect(compiled.getSingleton(name)).toBe(`value:${name}`);
      expect(c.resolve(name)).toBe(`value:${name}`);
      expect(compiled.has(name)).toBe(true);
    }

    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect(({} as Record<string, unknown>)[marker]).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>)[marker]).toBeUndefined();
    expect(typeof Object.prototype.hasOwnProperty).toBe('function');
  });

  it('reports exact errors for compiled accessors on unknown and request-scoped tokens', () => {
    @Service({ scope: 'request' })
    class RequestOnly {
      readonly tag = 'request-only';
    }

    const c = createContainer();
    c.register('SINGLETON', { useValue: 1 });
    c.register(RequestOnly, { useClass: RequestOnly });
    const compiled = c.compile();
    const missing = Symbol('missing');

    const unknownError = (() => {
      try {
        compiled.getSingleton(missing);
      } catch (err) {
        return err;
      }
      throw new Error('expected getSingleton to throw');
    })();
    expect(unknownError).toBeInstanceOf(DependencyResolutionError);
    expect((unknownError as DependencyResolutionError).code).toBe('DI_MISSING_DEPENDENCY');
    expect((unknownError as DependencyResolutionError).missingDependency).toBe(
      formatToken(missing),
    );

    expect(() => compiled.effectiveScopeOf(missing)).toThrow(DependencyResolutionError);
    expect(() => compiled.usesRequestScopeOf(missing)).toThrow(DependencyResolutionError);
    expect(() => compiled.getResolver(missing)).toThrow(DependencyResolutionError);
    expect(() => compiled.getRawResolver(missing)).toThrow(DependencyResolutionError);

    expect(() => compiled.getSingleton(RequestOnly)).toThrow(InvalidProviderError);
    expect(() => compiled.getResolver(RequestOnly)()).toThrow(InvalidProviderError);
    expect(() => compiled.resolveInRequest(missing, compiled.createRequestScope())).toThrow(
      DependencyResolutionError,
    );
    expect(() =>
      compiled.resolveInRequest('SINGLETON', { slots: undefined } as never),
    ).toThrow(InvalidProviderError);
  });

  it('adds entry tokens that are not registered while ignoring existing and non-function entries', () => {
    class Lazy {
      readonly tag = 'lazy';
    }
    class Registered {
      readonly tag = 'registered';
    }
    const c = createContainer();
    c.register(Registered, { useClass: Registered });

    const compiled = c.compile({
      entryTokens: [Lazy, Registered, Symbol('not-a-ctor')],
    });

    expect(compiled.getSingleton(Lazy)).toBeInstanceOf(Lazy);
    expect(compiled.has(Registered)).toBe(true);
    expect(compiled.has(Symbol('other'))).toBe(false);
  });

  it('resolves zero-dependency factories and honours multi:false collision semantics', async () => {
    const c = createContainer();
    c.register('ZERO', { useFactory: () => 42 });
    expect(c.resolve('ZERO')).toBe(42);

    c.register('MULTI', { useValue: 'first' }, { multi: false });
    c.register('MULTI', { useValue: 'second' }, { multi: false });
    expect(c.resolveAll('MULTI')).toEqual(['second']);
    expect(c.resolve('MULTI')).toBe('second');

    c.register('MANY', { useValue: 'a' });
    c.register('MANY', { useValue: 'b' });
    expect(c.resolveAll('MANY')).toEqual(['a', 'b']);
  });

  it('detects circular factory graphs during retained bootstrap', async () => {
    const c = createContainer();
    c.register('A', { inject: ['B'], useFactory: (b: unknown) => ({ b }) });
    c.register('B', { inject: ['A'], useFactory: (a: unknown) => ({ a }) });

    await expect(c.bootstrap()).rejects.toBeInstanceOf(CircularDependencyError);
  });

  it('reads legacy design:paramtypes from getOwnMetadata and rejects non-array metadata', () => {
    class Dep {
      readonly tag = 'dep';
    }
    class UsesOwnMetadata {
      constructor(readonly dep: Dep) {}
    }
    class NonArrayMetadata {
      constructor(readonly dep: Dep) {}
    }
    const reflectAny = Reflect as unknown as Record<string, unknown>;
    const previousOwn = reflectAny.getOwnMetadata;
    reflectAny.getOwnMetadata = (key: string, target: unknown): unknown => {
      if (key === 'design:paramtypes' && target === UsesOwnMetadata) return [Dep];
      if (key === 'design:paramtypes' && target === NonArrayMetadata) return 'corrupt';
      return undefined;
    };

    try {
      expect(readDependencies(UsesOwnMetadata)).toEqual([{ token: Dep, optional: false }]);
      expect(() => readDependencies(NonArrayMetadata)).toThrow(MissingDependencyMetadataError);
    } finally {
      if (previousOwn === undefined) delete reflectAny.getOwnMetadata;
      else reflectAny.getOwnMetadata = previousOwn;
    }
  });

  it('fails fast on an unannotated inherited constructor instead of guessing dependencies', () => {
    class BaseWithParams {
      constructor(
        readonly first: string,
        readonly second: number,
      ) {}
    }
    class UnannotatedChild extends BaseWithParams {}

    const error = (() => {
      try {
        readDependencies(UnannotatedChild);
      } catch (err) {
        return err;
      }
      throw new Error('expected inherited metadata failure');
    })();
    expect(error).toBeInstanceOf(MissingDependencyMetadataError);
    expect((error as MissingDependencyMetadataError).code).toBe('DI_MISSING_METADATA');
    expect((error as MissingDependencyMetadataError).expectedParamCount).toBe(2);
  });

  it('distinguishes not-exported from not-imported module visibility failures', () => {
    const HIDDEN = Symbol('HIDDEN');
    const SHARED = Symbol('SHARED');

    class HiddenConsumer {
      static readonly inject = [HIDDEN] as const;
      constructor(readonly hidden: unknown) {}
    }
    class SharedConsumer {
      static readonly inject = [SHARED] as const;
      constructor(readonly shared: unknown) {}
    }

    const c = createContainer();
    c.register(HIDDEN, { useValue: 'hidden' });
    c.register(SHARED, { useValue: 'shared' });
    c.register(HiddenConsumer, { useClass: HiddenConsumer });
    c.register(SharedConsumer, { useClass: SharedConsumer });

    const hiddenProvider = { name: 'HiddenProvider', providers: [HIDDEN], exports: [] };
    const hiddenConsumer = {
      name: 'HiddenConsumerModule',
      imports: [hiddenProvider],
      controllers: [HiddenConsumer],
      exports: [],
    };
    const hiddenError = (() => {
      try {
        c.compile({ modules: [hiddenProvider, hiddenConsumer] });
      } catch (err) {
        return err;
      }
      throw new Error('expected not-exported visibility failure');
    })();
    expect(hiddenError).toBeInstanceOf(ModuleVisibilityError);
    expect((hiddenError as ModuleVisibilityError).code).toBe('DI_MODULE_VISIBILITY');
    expect((hiddenError as ModuleVisibilityError).message).toContain('does not list it in exports');

    const sharedProvider = { name: 'SharedProvider', providers: [SHARED], exports: [SHARED] };
    const unrelated = { name: 'Unrelated', providers: [], exports: [] };
    const sharedConsumer = {
      name: 'SharedConsumerModule',
      imports: [unrelated],
      controllers: [SharedConsumer],
      exports: [],
    };
    const importError = (() => {
      try {
        c.compile({ modules: [sharedProvider, unrelated, sharedConsumer] });
      } catch (err) {
        return err;
      }
      throw new Error('expected not-imported visibility failure');
    })();
    expect(importError).toBeInstanceOf(ModuleVisibilityError);
    expect((importError as ModuleVisibilityError).message).toContain('does not import module');
  });

  it('accepts shared multi-owner tokens and unregistered module controllers', () => {
    const SHARED = Symbol('SHARED');
    class UnregisteredController {
      readonly tag = 'unregistered';
    }
    class Consumer {
      static readonly inject = [SHARED] as const;
      constructor(readonly shared: unknown) {}
    }

    const c = createContainer();
    c.register(SHARED, { useValue: 'shared' });
    c.register(Consumer, { useClass: Consumer });

    const ownerA = {
      name: 'OwnerA',
      providers: [SHARED],
      controllers: [UnregisteredController],
      exports: [SHARED],
    };
    const ownerB = { name: 'OwnerB', imports: [ownerA], providers: [SHARED], exports: [SHARED] };
    const consumer = {
      name: 'ConsumerModule',
      imports: [ownerA],
      providers: [Consumer],
      exports: [],
    };

    const compiled = c.compile({ modules: [ownerA, ownerB, consumer] });
    expect(compiled.has(SHARED)).toBe(true);
    expect(compiled.has(Consumer)).toBe(true);
    expect(compiled.getSingleton(Consumer).shared).toBe('shared');
  });

  it('returns a zero-allocation plan for singleton-only roots and rejects unknown plan tokens', () => {
    const c = createContainer();
    c.register('SINGLETON', { useValue: 'static' });
    const compiled = c.compile();
    const plan = compiled.compileRoutePlan(['SINGLETON']);

    expect(plan.mode).toBe('none');
    expect(plan.slotCount).toBe(0);
    expect(plan.hasDisposers).toBe(false);
    expect(plan.getResolver('SINGLETON')()).toBe('static');
    expect(() => plan.getResolver(Symbol('unknown'))).toThrow(DependencyResolutionError);
    expect(plan.createSlots()).toEqual([]);
  });

  it('runs init hooks once per instance and shutdown hooks in reverse with isolation', async () => {
    const order: string[] = [];
    const duplicate = {
      onInit: () => {
        order.push('init');
      },
    };
    await runInitHooks([duplicate, duplicate, { notAHook: true }]);
    expect(order).toEqual(['init']);

    expect(await runShutdownHooks([])).toEqual([]);

    const hanging = {
      onShutdown: () => new Promise<void>(() => undefined),
    };
    const throwing = {
      onShutdown: () => {
        throw new Error('sync shutdown failure');
      },
    };
    const final = {
      onShutdown: () => {
        order.push('shutdown-final');
      },
    };
    const anonymous = Object.create(Object.prototype) as { onShutdown: () => void };
    anonymous.onShutdown = () => {
      throw new Error('anonymous failure');
    };

    const errors = await runShutdownHooks([final, anonymous, throwing, hanging], { timeout: 25 });
    expect(order).toContain('shutdown-final');
    expect(errors.some((err) => err instanceof TeardownTimeoutError)).toBe(true);
    expect(errors.some((err) => err.message.includes('<AnonymousService>'))).toBe(true);
    expect(errors.some((err) => err.message === 'sync shutdown failure')).toBe(true);
  });

  it('formats delayed tokens that fail to resolve without leaking internals', () => {
    expect(
      formatToken({
        __nextrushDelay: true,
        forwardRef: () => {
          throw new Error('forward ref exploded');
        },
      }),
    ).toBe('delay(<Unresolved>)');
  });
});
