import { describe, expect, it } from 'vitest';
import {
  CircularDependencyError,
  Injectable,
  InvalidProviderError,
  Service,
  createContainer,
  createToken,
  delay,
  type OnInit,
  type OnShutdown,
} from '../index.js';

describe('opt-in lazy singleton providers', () => {
  it('defers factory and transitive singleton dependents until first resolution, then caches once', () => {
    const DB_CLIENT = createToken<{ url: string }>('DB_CLIENT');
    let dbCalls = 0;
    let repoCalls = 0;
    let eagerCalls = 0;

    @Service()
    class EagerMetrics {
      readonly started = ++eagerCalls;
    }

    @Service()
    class UserRepo {
      static readonly inject = [DB_CLIENT] as const;
      readonly created = ++repoCalls;
      constructor(readonly db: { url: string }) {}
    }

    @Service()
    class UserService {
      static readonly inject = [UserRepo, EagerMetrics] as const;
      constructor(
        readonly repo: UserRepo,
        readonly metrics: EagerMetrics,
      ) {}
    }

    const container = createContainer();
    container.register(
      DB_CLIENT,
      {
        useFactory: () => {
          dbCalls++;
          return { url: 'postgres://lazy' };
        },
      },
      { lazy: true },
    );
    container.register(EagerMetrics, { useClass: EagerMetrics });
    container.register(UserRepo, { useClass: UserRepo });
    container.register(UserService, { useClass: UserService });

    const compiled = container.compile();

    expect(eagerCalls).toBe(1);
    expect(dbCalls).toBe(0);
    expect(repoCalls).toBe(0);
    expect(compiled.isLazyOf(DB_CLIENT)).toBe(true);
    expect(compiled.isLazyOf(UserRepo)).toBe(true);
    expect(compiled.isLazyOf(UserService)).toBe(true);
    expect(compiled.isLazyOf(EagerMetrics)).toBe(false);

    const svc1 = compiled.getSingleton(UserService);
    expect(dbCalls).toBe(1);
    expect(repoCalls).toBe(1);
    expect(svc1.repo.db.url).toBe('postgres://lazy');

    const svc2 = compiled.getSingleton(UserService);
    expect(svc2).toBe(svc1);
    expect(dbCalls).toBe(1);
    expect(repoCalls).toBe(1);
  });

  it('does not cache a failed lazy factory and allows subsequent recovery', () => {
    const DB_CLIENT = createToken<{ ok: true }>('DB_CLIENT');
    let envReady = false;
    let calls = 0;

    const container = createContainer();
    container.register(
      DB_CLIENT,
      {
        useFactory: () => {
          calls++;
          if (!envReady) throw new Error('DATABASE_URL missing');
          return { ok: true as const };
        },
      },
      { lazy: true },
    );

    const compiled = container.compile();
    expect(calls).toBe(0);
    expect(() => compiled.getSingleton(DB_CLIENT)).toThrow('DATABASE_URL missing');
    expect(calls).toBe(1);

    envReady = true;
    const first = compiled.getSingleton(DB_CLIENT);
    const second = compiled.getSingleton(DB_CLIENT);
    expect(first).toEqual({ ok: true });
    expect(second).toBe(first);
    expect(calls).toBe(2);
  });

  it('runs onShutdown only on lazy singletons that were actually instantiated', async () => {
    const shutdownLog: string[] = [];

    @Service({ lazy: true })
    class UsedLazyPool implements OnShutdown {
      onShutdown(): void {
        shutdownLog.push('used');
      }
    }

    @Service({ lazy: true })
    class UnusedLazyPool implements OnShutdown {
      constructor() {
        shutdownLog.push('unused-constructed');
      }
      onShutdown(): void {
        shutdownLog.push('unused');
      }
    }

    const container = createContainer();
    container.register(UsedLazyPool, { useClass: UsedLazyPool });
    container.register(UnusedLazyPool, { useClass: UnusedLazyPool });

    const compiled = container.compile();
    expect(shutdownLog).toEqual([]);

    compiled.getSingleton(UsedLazyPool);
    await compiled.shutdown();

    expect(shutdownLog).toEqual(['used']);
  });

  it('works cleanly when a request-scoped service depends on a lazy singleton via compileRoutePlan', () => {
    const DB_CLIENT = createToken<{ tag: string }>('DB_CLIENT');
    let dbCalls = 0;

    @Injectable({ scope: 'request' })
    class RequestHandlerSvc {
      static readonly inject = [DB_CLIENT] as const;
      constructor(readonly db: { tag: string }) {}
    }

    const container = createContainer();
    container.register(
      DB_CLIENT,
      {
        useFactory: () => {
          dbCalls++;
          return { tag: 'lazy-db' };
        },
      },
      { lazy: true },
    );
    container.register(RequestHandlerSvc, { useClass: RequestHandlerSvc });

    const compiled = container.compile();
    const plan = compiled.compileRoutePlan([RequestHandlerSvc]);
    expect(dbCalls).toBe(0);

    const resolve = plan.getResolver(RequestHandlerSvc);
    const s1 = plan.createSlots();
    const inst1 = resolve(s1);
    expect(inst1.db.tag).toBe('lazy-db');
    expect(dbCalls).toBe(1);

    const s2 = plan.createSlots();
    const inst2 = resolve(s2);
    expect(inst2).not.toBe(inst1);
    expect(inst2.db).toBe(inst1.db);
    expect(dbCalls).toBe(1);
  });

  it('rejects async useFactory combined with lazy: true', () => {
    const ASYNC_LAZY = createToken<string>('ASYNC_LAZY');
    const container = createContainer();
    container.register(
      ASYNC_LAZY,
      {
        useFactory: async () => 'nope',
      },
      { lazy: true },
    );
    expect(() => container.compile()).toThrow(InvalidProviderError);
  });

  it('throws CircularDependencyError (not stack overflow) on re-entrant lazy delay() access in constructor', () => {
    interface LazyCycleBLike {
      readonly label: string;
    }

    @Service({ lazy: true })
    class LazyCycleA {
      static readonly inject = [delay(() => LazyCycleB)] as const;
      constructor(readonly b: LazyCycleBLike) {
        expect(b.label).toBeDefined();
      }
    }

    @Service()
    class LazyCycleB implements LazyCycleBLike {
      static readonly inject = [LazyCycleA] as const;
      readonly label = 'B';
      constructor(readonly a: LazyCycleA) {}
    }

    const container = createContainer();
    container.register(LazyCycleA, { useClass: LazyCycleA });
    container.register(LazyCycleB, { useClass: LazyCycleB });

    const compiled = container.compile();
    expect(() => compiled.getSingleton(LazyCycleA)).toThrow(CircularDependencyError);
  });

  it('rejects OnInit combined with lazy: true fail-closed at compile time', () => {
    @Service({ lazy: true })
    class LazyInitService implements OnInit {
      onInit(): void {}
    }

    const container = createContainer();
    container.register(LazyInitService, { useClass: LazyInitService });
    expect(() => container.compile()).toThrow(InvalidProviderError);
  });

  it('reports lazy and prototype hasShutdown accurately in compiled.inspect() before instantiation', () => {
    @Service({ lazy: true })
    class LazyPool implements OnShutdown {
      onShutdown(): void {}
    }

    const container = createContainer();
    container.register(LazyPool, { useClass: LazyPool });
    const compiled = container.compile();

    const inspection = compiled.inspect();
    const entry = inspection.providers.find((p) => p.token === 'LazyPool');
    expect(entry).toMatchObject({
      token: 'LazyPool',
      declaredScope: 'singleton',
      effectiveScope: 'singleton',
      lazy: true,
      hasShutdown: true,
    });
  });
});
