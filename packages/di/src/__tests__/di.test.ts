import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import {
  CONTAINER,
  CircularDependencyError,
  DIError,
  DependencyResolutionError,
  InvalidProviderError,
  MissingDependencyMetadataError,
  ModuleVisibilityError,
  Optional,
  Repository,
  Service,
  TeardownTimeoutError,
  container as globalCompatContainer,
  createContainer,
  delay,
  getServiceScope,
  getServiceType,
  hasServiceMetadata,
  inject,
  isOnInit,
  isOnShutdown,
  type Container,
  type ModuleVisibilityNode,
  type OnInit,
  type OnShutdown,
} from '../index.js';

describe('@nextrush/di v4 — compiled zero-dependency container', () => {
  it('resolves singletons once at boot via static inject (zero reflection)', () => {
    let repoConstructs = 0;
    let svcConstructs = 0;

    class UserRepo {
      constructor() {
        repoConstructs++;
      }
      find(id: string) {
        return { id, name: 'Ada' };
      }
    }

    class UserService {
      static readonly inject = [UserRepo] as const;
      constructor(readonly repo: UserRepo) {
        svcConstructs++;
      }
    }

    const c = createContainer();
    c.register(UserRepo, { useClass: UserRepo });
    c.register(UserService, { useClass: UserService });

    const compiled = c.compile();
    assert.equal(repoConstructs, 1);
    assert.equal(svcConstructs, 1);
    assert.equal(compiled.requestSlotCount, 0);
    assert.equal(compiled.effectiveScopeOf(UserService), 'singleton');

    const a = compiled.getSingleton(UserService);
    const b = compiled.getSingleton(UserService);
    assert.equal(a, b);
    assert.deepEqual(a.repo.find('42'), { id: '42', name: 'Ada' });
    assert.equal(repoConstructs, 1);
    assert.equal(svcConstructs, 1);
  });

  it('supports transient scope creating a fresh instance on every resolution', () => {
    let count = 0;
    class TokenGen {
      readonly id = ++count;
    }

    const c = createContainer();
    c.register(TokenGen, { useClass: TokenGen }, { scope: 'transient' });
    const compiled = c.compile();

    assert.equal(compiled.effectiveScopeOf(TokenGen), 'transient');
    const resolver = compiled.getResolver(TokenGen);
    const first = resolver();
    const second = resolver();
    assert.notEqual(first, second);
    assert.equal(first.id, 1);
    assert.equal(second.id, 2);
  });

  it('assigns dense integer slots for request scope and bubbles transitive request scope', () => {
    let reqCtxCount = 0;
    let svcCount = 0;

    @Service({ scope: 'request' })
    class RequestContext {
      readonly traceId = `trace-${++reqCtxCount}`;
    }

    // Declared singleton, but depends on request-scoped RequestContext -> must bubble!
    @Service({ scope: 'singleton' })
    class AuditService {
      static readonly inject = [RequestContext] as const;
      readonly instanceId = ++svcCount;
      constructor(readonly reqCtx: RequestContext) {}
    }

    const c = createContainer();
    c.register(RequestContext, { useClass: RequestContext });
    c.register(AuditService, { useClass: AuditService });

    const compiled = c.compile();
    assert.equal(compiled.effectiveScopeOf(RequestContext), 'request');
    assert.equal(compiled.effectiveScopeOf(AuditService), 'request');
    assert.equal(compiled.requestSlotCount, 2);
    assert.equal(typeof compiled.getSlotId(RequestContext), 'number');
    assert.equal(typeof compiled.getSlotId(AuditService), 'number');
    assert.equal(reqCtxCount, 0);
    assert.equal(svcCount, 0);

    const scopeA = compiled.createRequestScope();
    const scopeB = compiled.createRequestScope();

    const auditA1 = compiled.resolveInRequest(AuditService, scopeA);
    const auditA2 = compiled.resolveInRequest(AuditService, scopeA);
    const auditB = compiled.resolveInRequest(AuditService, scopeB);

    // Same instance within one request, completely isolated across requests.
    assert.equal(auditA1, auditA2);
    assert.notEqual(auditA1, auditB);
    assert.equal(auditA1.reqCtx.traceId, 'trace-1');
    assert.equal(auditB.reqCtx.traceId, 'trace-2');
    assert.equal(reqCtxCount, 2);
    assert.equal(svcCount, 2);
  });

  it('caches undefined request-scoped factory values without re-invoking factory', () => {
    let calls = 0;
    const OPT_USER = Symbol('OPT_USER');

    const c = createContainer();
    c.register(
      OPT_USER,
      {
        useFactory: () => {
          calls++;
          return undefined;
        },
      },
      { scope: 'request' },
    );

    const compiled = c.compile();
    const scope = compiled.createRequestScope();
    assert.equal(compiled.resolveInRequest(OPT_USER, scope), undefined);
    assert.equal(compiled.resolveInRequest(OPT_USER, scope), undefined);
    assert.equal(calls, 1);
  });

  it('rejects singleton -> request dependency when strictScopes is "error"', () => {
    class ReqDep {}
    class BadSingleton {
      static readonly inject = [ReqDep] as const;
      constructor(readonly dep: ReqDep) {}
    }

    const c = createContainer();
    c.register(ReqDep, { useClass: ReqDep }, { scope: 'request' });
    c.register(BadSingleton, { useClass: BadSingleton }, { scope: 'singleton' });

    assert.throws(
      () => c.compile({ strictScopes: 'error' }),
      (err: unknown) => err instanceof InvalidProviderError && err.code === 'DI_INVALID_PROVIDER',
    );
  });

  it('supports @Optional() and descriptor optional dependencies', () => {
    const METRICS = Symbol('METRICS');

    class AppService {
      static readonly inject = [{ token: METRICS, optional: true }] as const;
      constructor(readonly metrics?: { track: () => void }) {}
    }

    class DecoratedService {
      constructor(
        @inject(METRICS) @Optional() readonly metrics?: { track: () => void },
      ) {}
    }

    const c = createContainer();
    c.register(AppService, { useClass: AppService });
    c.register(DecoratedService, { useClass: DecoratedService });

    const compiled = c.compile();
    assert.equal(compiled.getSingleton(AppService).metrics, undefined);
    assert.equal(compiled.getSingleton(DecoratedService).metrics, undefined);
  });

  it('detects unbroken dependency cycles structurally with exact cycle path', () => {
    class CycleA {
      static inject: readonly unknown[] = [];
      constructor(readonly b: CycleB) {}
    }
    class CycleB {
      static readonly inject = [CycleA] as const;
      constructor(readonly a: CycleA) {}
    }
    CycleA.inject = [CycleB];

    const c = createContainer();
    c.register(CycleA, { useClass: CycleA });
    c.register(CycleB, { useClass: CycleB });

    assert.throws(
      () => c.compile(),
      (err: unknown) =>
        err instanceof CircularDependencyError &&
        err.code === 'DI_CIRCULAR_DEPENDENCY' &&
        err.cycle.includes('CycleA') &&
        err.cycle.includes('CycleB'),
    );
  });

  it('breaks intentional cycles cleanly using delay(() => Target)', () => {
    class ServiceA {
      static readonly inject = [delay(() => ServiceB)] as const;
      readonly label = 'A';
      constructor(readonly b: ServiceB) {}
      greet() {
        return `A->${this.b.label}`;
      }
    }

    class ServiceB {
      static readonly inject = [ServiceA] as const;
      readonly label = 'B';
      constructor(readonly a: ServiceA) {}
      greet() {
        return `B->${this.a.label}`;
      }
    }

    const c = createContainer();
    c.register(ServiceA, { useClass: ServiceA });
    c.register(ServiceB, { useClass: ServiceB });

    const compiled = c.compile();
    const a = compiled.getSingleton(ServiceA);
    const b = compiled.getSingleton(ServiceB);
    assert.equal(a.greet(), 'A->B');
    assert.equal(b.greet(), 'B->A');
  });

  it('throws actionable DependencyResolutionError on missing required token', () => {
    const MISSING = Symbol('DB_POOL');
    class Repo {
      static readonly inject = [MISSING] as const;
      constructor(readonly pool: unknown) {}
    }

    const c = createContainer();
    c.register(Repo, { useClass: Repo });

    assert.throws(
      () => c.compile(),
      (err: unknown) =>
        err instanceof DependencyResolutionError &&
        err.code === 'DI_MISSING_DEPENDENCY' &&
        err.chain.includes('Repo'),
    );
  });

  it('supports resolveAll, createChild isolation, and async bootstrap()', async () => {
    const PLUGIN = Symbol('PLUGIN');
    const ASYNC_DB = Symbol('ASYNC_DB');

    const root = createContainer();
    root.register(PLUGIN, { useValue: 'p1' });
    root.register(PLUGIN, { useValue: 'p2' });
    root.register(ASYNC_DB, {
      useFactory: async () => {
        await Promise.resolve();
        return { connected: true };
      },
    });

    assert.deepEqual(root.resolveAll(PLUGIN), ['p1', 'p2']);

    await root.bootstrap();
    const compiled = root.compile();
    assert.deepEqual(compiled.getSingleton(ASYNC_DB), { connected: true });

    const child = root.createChild();
    child.register(PLUGIN, { useValue: 'p3' });
    assert.deepEqual(child.resolveAll(PLUGIN), ['p1', 'p2', 'p3']);
    assert.deepEqual(root.resolveAll(PLUGIN), ['p1', 'p2']);
  });

  it('never mutates global container from @Service/@Repository decorators', () => {
    @Repository({ scope: 'singleton' })
    class IsolatedRepo {}

    assert.equal(hasServiceMetadata(IsolatedRepo), true);
    assert.equal(getServiceType(IsolatedRepo), 'repository');
    assert.equal(getServiceScope(IsolatedRepo), 'singleton');
    assert.equal(globalCompatContainer.isRegistered(IsolatedRepo), false);
  });

  it('enforces @Module({ exports }) visibility rules at boot time (0 ns hot-path cost)', () => {
    class SecretCrypto {}
    class PublicAuth {
      static readonly inject = [SecretCrypto] as const;
      constructor(readonly crypto: SecretCrypto) {}
    }
    class ConsumerValid {
      static readonly inject = [PublicAuth] as const;
      constructor(readonly auth: PublicAuth) {}
    }
    class ConsumerIllegalPrivate {
      static readonly inject = [SecretCrypto] as const;
      constructor(readonly crypto: SecretCrypto) {}
    }

    const authModule: ModuleVisibilityNode = {
      name: 'AuthModule',
      providers: [SecretCrypto, PublicAuth],
      exports: [PublicAuth], // SecretCrypto is intentionally private!
    };

    // Valid: ConsumerValid imports AuthModule and only uses exported PublicAuth.
    const validAppModule: ModuleVisibilityNode = {
      name: 'AppModule',
      imports: [authModule],
      controllers: [ConsumerValid],
    };

    const c1 = createContainer();
    c1.register(SecretCrypto, { useClass: SecretCrypto });
    c1.register(PublicAuth, { useClass: PublicAuth });
    c1.register(ConsumerValid, { useClass: ConsumerValid });

    const compiled = c1.compile({ modules: [validAppModule] });
    assert.ok(compiled.getSingleton(ConsumerValid).auth instanceof PublicAuth);

    // Invalid: ConsumerIllegalPrivate tries to inject unexported SecretCrypto!
    const badAppModule: ModuleVisibilityNode = {
      name: 'AppModule',
      imports: [authModule],
      controllers: [ConsumerIllegalPrivate],
    };

    const c2 = createContainer();
    c2.register(SecretCrypto, { useClass: SecretCrypto });
    c2.register(PublicAuth, { useClass: PublicAuth });
    c2.register(ConsumerIllegalPrivate, { useClass: ConsumerIllegalPrivate });

    assert.throws(
      () => c2.compile({ modules: [badAppModule] }),
      (err: unknown) =>
        err instanceof ModuleVisibilityError &&
        err.code === 'DI_MODULE_VISIBILITY' &&
        err.consumerModule === 'AppModule' &&
        err.providerModule === 'AuthModule' &&
        err.token === 'SecretCrypto',
    );
  });

  it('fails fast at boot with MissingDependencyMetadataError when constructor has params but no metadata', () => {
    class Repo {}
    class ForgotMetadataService {
      constructor(readonly repo: Repo) {}
    }

    const c = createContainer();
    c.register(Repo, { useClass: Repo });
    c.register(ForgotMetadataService, { useClass: ForgotMetadataService });

    assert.throws(
      () => c.compile(),
      (err: unknown) =>
        err instanceof MissingDependencyMetadataError &&
        err.code === 'DI_MISSING_METADATA' &&
        err.expectedParamCount === 1 &&
        err.message.includes('static readonly inject') &&
        err.message.includes('@inject') &&
        err.message.includes('reflect-metadata'),
    );
  });

  it('automatically supports classic emitDecoratorMetadata + Reflect.getMetadata when present', () => {
    class ReflectedRepo {
      ok = true;
    }
    class ClassicService {
      // No static inject, no @inject — relies purely on Reflect.getMetadata('design:paramtypes', ...)
      constructor(readonly repo: ReflectedRepo) {}
    }

    const reflectAny = Reflect as unknown as Record<string, unknown>;
    const prev = reflectAny['getMetadata'];
    reflectAny['getMetadata'] = (key: string, target: unknown) => {
      if (key === 'design:paramtypes' && target === ClassicService) {
        return [ReflectedRepo];
      }
      return undefined;
    };

    try {
      const c = createContainer();
      c.register(ReflectedRepo, { useClass: ReflectedRepo });
      c.register(ClassicService, { useClass: ClassicService });
      const compiled = c.compile();
      assert.equal(compiled.getSingleton(ClassicService).repo.ok, true);
    } finally {
      if (prev === undefined) delete reflectAny['getMetadata'];
      else reflectAny['getMetadata'] = prev;
    }
  });

  it('resolves request-scoped FactoryProvider using the active request slots', () => {
    let seq = 0;
    const REQ_ID = Symbol('REQ_ID');
    const REQ_LOGGER = Symbol('REQ_LOGGER');

    const c = createContainer();
    c.register(REQ_ID, { useFactory: () => `req-${++seq}` }, { scope: 'request' });
    c.register(
      REQ_LOGGER,
      {
        inject: [CONTAINER, REQ_ID],
        useFactory: (scoped, id) => ({
          injectedId: id,
          resolvedId: (scoped as Container).resolve(REQ_ID),
        }),
      },
      { scope: 'request' },
    );

    const compiled = c.compile();
    const s1 = compiled.createRequestScope();
    const s2 = compiled.createRequestScope();

    const l1 = compiled.resolveInRequest<{ injectedId: string; resolvedId: string }>(REQ_LOGGER, s1);
    const l2 = compiled.resolveInRequest<{ injectedId: string; resolvedId: string }>(REQ_LOGGER, s2);
    assert.deepEqual(l1, { injectedId: 'req-1', resolvedId: 'req-1' });
    assert.deepEqual(l2, { injectedId: 'req-2', resolvedId: 'req-2' });
  });

  it('runs OnInit in strict topological order and OnShutdown in reverse with isolation & timeout (RFC-009 / RFC-022)', async () => {
    const events: string[] = [];

    class Database implements OnInit, OnShutdown {
      onInit() {
        events.push('init:db');
      }
      onShutdown() {
        events.push('shutdown:db');
      }
    }

    class BrokenCache implements OnInit, OnShutdown {
      static readonly inject = [Database] as const;
      constructor(readonly db: Database) {}
      onInit() {
        events.push('init:cache');
      }
      onShutdown() {
        events.push('shutdown:cache-throws');
        throw new Error('cache disconnect failed');
      }
    }

    class HungWorker implements OnShutdown {
      static readonly inject = [BrokenCache] as const;
      constructor(readonly cache: BrokenCache) {}
      onShutdown() {
        events.push('shutdown:worker-hangs');
        return new Promise<void>(() => {
          // intentionally never resolves
        });
      }
    }

    const c = createContainer();
    c.register(Database, { useClass: Database });
    c.register(BrokenCache, { useClass: BrokenCache });
    c.register(HungWorker, { useClass: HungWorker });

    const compiled = c.compile();
    assert.equal(compiled.hasLifecycleHooks, true);
    assert.equal(isOnInit(compiled.getSingleton(Database)), true);
    assert.equal(isOnShutdown(compiled.getSingleton(HungWorker)), true);

    await compiled.init();
    await compiled.init(); // idempotent!
    assert.deepEqual(events, ['init:db', 'init:cache']);

    const errors = await compiled.shutdown({ timeout: 30 });
    assert.equal(errors.length, 2);
    assert.equal(errors[0] instanceof TeardownTimeoutError, true);
    assert.equal(errors[1]?.message, 'cache disconnect failed');
    // Database MUST still shut down even after HungWorker timed out and BrokenCache threw!
    assert.deepEqual(events, [
      'init:db',
      'init:cache',
      'shutdown:worker-hangs',
      'shutdown:cache-throws',
      'shutdown:db',
    ]);
  });

  it('preserves transient semantics when transient depends on request scope while bubbling singletons', () => {
    let loggerSeq = 0;
    let reqSeq = 0;

    @Service({ scope: 'request' })
    class ReqCtx {
      readonly reqId = ++reqSeq;
    }

    @Service({ scope: 'transient' })
    class TransientLogger {
      static readonly inject = [ReqCtx] as const;
      readonly loggerId = ++loggerSeq;
      constructor(readonly req: ReqCtx) {}
    }

    // Singleton depending on transient->request must bubble to 'request',
    // while TransientLogger stays 'transient' (2 fresh instances per consumer!).
    @Service({ scope: 'singleton' })
    class ServiceA {
      static readonly inject = [TransientLogger] as const;
      constructor(readonly log: TransientLogger) {}
    }

    @Service({ scope: 'singleton' })
    class ServiceB {
      static readonly inject = [TransientLogger] as const;
      constructor(readonly log: TransientLogger) {}
    }

    const c = createContainer();
    c.register(ReqCtx, { useClass: ReqCtx });
    c.register(TransientLogger, { useClass: TransientLogger });
    c.register(ServiceA, { useClass: ServiceA });
    c.register(ServiceB, { useClass: ServiceB });

    const compiled = c.compile();
    assert.equal(compiled.effectiveScopeOf(TransientLogger), 'transient');
    assert.equal(compiled.usesRequestScopeOf(TransientLogger), true);
    assert.equal(compiled.effectiveScopeOf(ServiceA), 'request');
    assert.equal(compiled.effectiveScopeOf(ServiceB), 'request');

    const scope = compiled.createRequestScope();
    const a = compiled.resolveInRequest(ServiceA, scope);
    const b = compiled.resolveInRequest(ServiceB, scope);
    // Same request context, DIFFERENT transient logger instances!
    assert.equal(a.log.req, b.log.req);
    assert.notEqual(a.log, b.log);
    assert.equal(a.log.loggerId, 1);
    assert.equal(b.log.loggerId, 2);

    // strictScopes='error' must still reject singleton -> transient -> request!
    assert.throws(
      () => c.compile({ strictScopes: 'error' }),
      (err: unknown) => err instanceof InvalidProviderError,
    );
  });

  it('compiles Data-Oriented per-route plans (none, tree=0 slots, compact=1 slot in 30-provider app)', () => {
    let reqSeq = 0;
    const CTX_TOK = Symbol('CTX');

    @Service({ scope: 'singleton' })
    class SharedSingleton {
      readonly ok = true;
    }

    @Service({ scope: 'request' })
    class SharedReqUser {
      readonly id = ++reqSeq;
    }

    @Service({ scope: 'request' })
    class TreeLeaf {
      static readonly inject = [CTX_TOK] as const;
      constructor(readonly ctx: { tenant: string }) {}
    }

    class TreeCtrl {
      static readonly inject = [SharedSingleton, TreeLeaf] as const;
      constructor(readonly s: SharedSingleton, readonly leaf: TreeLeaf) {}
    }

    class DiamondGuard {
      static readonly inject = [SharedReqUser] as const;
      constructor(readonly user: SharedReqUser) {}
    }

    class DiamondCtrl {
      static readonly inject = [SharedReqUser] as const;
      constructor(readonly user: SharedReqUser) {}
    }

    const c = createContainer();
    c.register(CTX_TOK, { useValue: undefined }, { scope: 'request' });
    c.register(SharedSingleton, { useClass: SharedSingleton });
    c.register(SharedReqUser, { useClass: SharedReqUser });
    c.register(TreeLeaf, { useClass: TreeLeaf });
    c.register(TreeCtrl, { useClass: TreeCtrl });
    c.register(DiamondGuard, { useClass: DiamondGuard });
    c.register(DiamondCtrl, { useClass: DiamondCtrl });

    // Add 25 unrelated request-scoped services to simulate a large app!
    for (let i = 0; i < 25; i++) {
      c.register(`UNRELATED_REQ_${i}`, { useValue: i }, { scope: 'request' });
    }

    const compiled = c.compile();
    assert.ok(compiled.requestSlotCount >= 30);

    // 1. Pure singleton plan -> mode: 'none', 0 slots
    const nonePlan = compiled.compileRoutePlan([SharedSingleton]);
    assert.equal(nonePlan.mode, 'none');
    assert.equal(nonePlan.slotCount, 0);

    // 2. Tree request graph -> mode: 'tree', 0 slots (ZERO heap slot array!), ctx passed in register!
    const treePlan = compiled.compileRoutePlan([TreeCtrl], { contextToken: CTX_TOK });
    assert.equal(treePlan.mode, 'tree');
    assert.equal(treePlan.slotCount, 0);
    const treeCtrl = treePlan.getResolver<TreeCtrl>(TreeCtrl)(undefined, { tenant: 'acme' });
    assert.equal(treeCtrl.s.ok, true);
    assert.equal(treeCtrl.leaf.ctx.tenant, 'acme');

    // 3. Diamond request graph -> mode: 'compact', slotCount: 1 (NOT 30!)
    const diamondPlan = compiled.compileRoutePlan([DiamondCtrl, DiamondGuard], { contextToken: CTX_TOK });
    assert.equal(diamondPlan.mode, 'compact');
    assert.equal(diamondPlan.slotCount, 1);

    const slots1 = diamondPlan.createSlots();
    assert.equal(slots1.length, 1);
    const g1 = diamondPlan.getResolver<DiamondGuard>(DiamondGuard)(slots1);
    const c1 = diamondPlan.getResolver<DiamondCtrl>(DiamondCtrl)(slots1);
    assert.equal(g1.user, c1.user); // Same SharedReqUser within 1 request!

    const slots2 = diamondPlan.createSlots();
    const c2 = diamondPlan.getResolver<DiamondCtrl>(DiamondCtrl)(slots2);
    assert.notEqual(c1.user, c2.user); // Isolated across requests!
  });

  it('guards request-scoped delay() cycles against eager constructor recursion (NestJS #5778/#18181)', () => {
    class LazyReqA {
      static readonly inject = [delay(() => LazyReqB)] as const;
      readonly tag = 'A';
      constructor(readonly b: LazyReqB) {}
      callB() {
        return `A->${this.b.tag}`;
      }
    }
    class LazyReqB {
      static readonly inject = [LazyReqA] as const;
      readonly tag = 'B';
      constructor(readonly a: LazyReqA) {}
      callA() {
        return `B->${this.a.tag}`;
      }
    }

    const c1 = createContainer();
    c1.register(LazyReqA, { useClass: LazyReqA }, { scope: 'request' });
    c1.register(LazyReqB, { useClass: LazyReqB }, { scope: 'request' });
    const compiled1 = c1.compile();
    const s = compiled1.createRequestScope();
    const a = compiled1.resolveInRequest(LazyReqA, s);
    assert.equal(a.callB(), 'A->B');
    assert.equal(a.b.callA(), 'B->A');

    // Eager access inside constructor must throw CircularDependencyError instead of stack overflow!
    class EagerReqA {
      static readonly inject = [delay(() => EagerReqB)] as const;
      constructor(readonly b: EagerReqB) {
        void b.ping();
      }
    }
    class EagerReqB {
      static readonly inject = [EagerReqA] as const;
      constructor(readonly a: EagerReqA) {}
      ping() {
        return 'pong';
      }
    }

    const c2 = createContainer();
    c2.register(EagerReqA, { useClass: EagerReqA }, { scope: 'request' });
    c2.register(EagerReqB, { useClass: EagerReqB }, { scope: 'request' });
    const compiled2 = c2.compile();
    const s2 = compiled2.createRequestScope();
    assert.throws(
      () => compiled2.resolveInRequest(EagerReqA, s2),
      (err: unknown) => err instanceof CircularDependencyError,
    );
  });

  it('resolves FactoryProvider.inject in topological order during async bootstrap() and dynamic resolve()', async () => {
    const CONFIG = Symbol('CONFIG');
    const DB = Symbol('DB');

    const c = createContainer();
    // Register DB BEFORE CONFIG intentionally to prove topological async bootstrap ordering!
    c.register(DB, {
      inject: [CONFIG],
      useFactory: async (cfg) => {
        await Promise.resolve();
        return { url: (cfg as { url: string }).url, connected: true };
      },
    });
    c.register(CONFIG, {
      useFactory: async () => {
        await Promise.resolve();
        return { url: 'postgres://localhost/nextrush' };
      },
    });

    await c.bootstrap();
    const compiled = c.compile();
    assert.deepEqual(compiled.getSingleton(DB), {
      url: 'postgres://localhost/nextrush',
      connected: true,
    });

    // Dynamic resolve() must also forward FactoryProvider.inject arguments!
    const cDyn = createContainer();
    cDyn.register('BASE', { useValue: 10 });
    cDyn.register('DOUBLED', {
      inject: ['BASE'],
      useFactory: (base) => (base as number) * 2,
    });
    assert.equal(cDyn.resolve('DOUBLED'), 20);
  });

  it('blocks a module from smuggling/re-exporting an unexported private token from another module', () => {
    class SecretVault {}
    const vaultMod: ModuleVisibilityNode = {
      name: 'VaultModule',
      providers: [SecretVault],
      exports: [], // private!
    };
    const smugglerMod: ModuleVisibilityNode = {
      name: 'SmugglerModule',
      imports: [vaultMod],
      exports: [SecretVault], // illegal re-export!
    };

    const c = createContainer();
    c.register(SecretVault, { useClass: SecretVault });
    assert.throws(
      () => c.compile({ modules: [smugglerMod] }),
      (err: unknown) =>
        err instanceof ModuleVisibilityError &&
        err.consumerModule === 'SmugglerModule' &&
        err.providerModule === 'VaultModule' &&
        err.token === 'SecretVault',
    );
  });

  it('runs OnRequestEnd hooks in reverse topological order with sync fast-path and error isolation', async () => {
    const events: string[] = [];

    @Service({ scope: 'request' })
    class DbConn {
      onRequestEnd() {
        events.push('dispose:db');
      }
    }

    @Service({ scope: 'request' })
    class TxUnitOfWork {
      static readonly inject = [DbConn] as const;
      constructor(readonly db: DbConn) {}
      onRequestEnd() {
        events.push('dispose:tx-throws');
        throw new Error('tx rollback warning');
      }
    }

    const c = createContainer();
    c.register(DbConn, { useClass: DbConn });
    c.register(TxUnitOfWork, { useClass: TxUnitOfWork });
    const compiled = c.compile();

    assert.equal(compiled.hasRequestDisposers, true);
    const scope = compiled.createRequestScope();
    compiled.resolveInRequest(TxUnitOfWork, scope);

    // Still runs DbConn after TxUnitOfWork throws, and surfaces disposal error when no observer is provided.
    assert.throws(
      () => compiled.disposeRequestScope(scope),
      (err: unknown) => err instanceof Error && err.message === 'tx rollback warning',
    );
    assert.deepEqual(events, ['dispose:tx-throws', 'dispose:db']);

    // With onDisposalError observer, error is reported non-fatally and sync fast path returns undefined.
    const observed: Error[] = [];
    const compiledWithObserver = c.compile({
      onDisposalError: (err) => observed.push(err),
    });
    const scope2 = compiledWithObserver.createRequestScope();
    compiledWithObserver.resolveInRequest(TxUnitOfWork, scope2);
    const res = compiledWithObserver.disposeRequestScope(scope2);
    assert.equal(res, undefined);
    assert.equal(observed.length, 1);
    assert.equal(observed[0]!.message, 'tx rollback warning');
  });

  it('hoists single-root request diamonds into CPU register (Plan B-SSA: mode=tree, slotCount=0)', () => {
    let authCreated = 0;

    @Service({ scope: 'request' })
    class ReqAuth {
      readonly id = ++authCreated;
    }

    @Service({ scope: 'request' })
    class OrdersSvc {
      static readonly inject = [ReqAuth] as const;
      constructor(readonly auth: ReqAuth) {}
    }

    @Service({ scope: 'request' })
    class AuditSvc {
      static readonly inject = [ReqAuth] as const;
      constructor(readonly auth: ReqAuth) {}
    }

    class CheckoutCtrl {
      static readonly inject = [OrdersSvc, AuditSvc] as const;
      constructor(
        readonly orders: OrdersSvc,
        readonly audit: AuditSvc,
      ) {}
    }

    const c = createContainer();
    c.register(ReqAuth, { useClass: ReqAuth });
    c.register(OrdersSvc, { useClass: OrdersSvc });
    c.register(AuditSvc, { useClass: AuditSvc });
    c.register(CheckoutCtrl, { useClass: CheckoutCtrl });
    const compiled = c.compile();

    const plan = compiled.compileRoutePlan([CheckoutCtrl]);
    // Single-root 1-shared-node diamond compiles to Plan B-SSA: zero slots[] array!
    assert.equal(plan.mode, 'tree');
    assert.equal(plan.slotCount, 0);

    const resolveCtrl = plan.getResolver<CheckoutCtrl>(CheckoutCtrl);
    const r1 = resolveCtrl(undefined);
    assert.equal(r1.orders.auth, r1.audit.auth); // Shared within 1 request!
    assert.equal(authCreated, 1);

    const r2 = resolveCtrl(undefined);
    assert.equal(r2.orders.auth, r2.audit.auth);
    assert.notEqual(r1.orders.auth, r2.orders.auth); // Isolated across requests!
    assert.equal(authCreated, 2);
  });

  it('preserves request-scoped singleton-per-request through transient diamond paths', () => {
    let reqCreated = 0;
    let transCreated = 0;

    @Service({ scope: 'request' })
    class ReqSession {
      readonly sid = ++reqCreated;
    }

    @Service({ scope: 'transient' })
    class TransientHelper {
      static readonly inject = [ReqSession] as const;
      readonly hid = ++transCreated;
      constructor(readonly session: ReqSession) {}
    }

    class DualTransientCtrl {
      static readonly inject = [TransientHelper, TransientHelper] as const;
      constructor(
        readonly h1: TransientHelper,
        readonly h2: TransientHelper,
      ) {}
    }

    const c = createContainer();
    c.register(ReqSession, { useClass: ReqSession });
    c.register(TransientHelper, { useClass: TransientHelper });
    c.register(DualTransientCtrl, { useClass: DualTransientCtrl });
    const compiled = c.compile();

    const plan = compiled.compileRoutePlan([DualTransientCtrl]);
    assert.equal(plan.mode, 'tree'); // SSA hoisted!
    assert.equal(plan.slotCount, 0);

    const ctrl = plan.getResolver<DualTransientCtrl>(DualTransientCtrl)(undefined);
    assert.notEqual(ctrl.h1, ctrl.h2); // Transient constructed TWICE!
    assert.equal(ctrl.h1.session, ctrl.h2.session); // Request service constructed ONCE!
    assert.equal(transCreated, 2);
    assert.equal(reqCreated, 1);
  });

  it('handles inherited constructor DI safely (own override, implicit inherit, fail-fast on unannotated subclass)', () => {
    class DepA {
      readonly name = 'A';
    }
    class DepB {
      readonly name = 'B';
    }

    class BaseSvc {
      static readonly inject = [DepA] as const;
      constructor(readonly dep: unknown) {}
    }

    // 1. Subclass with NO own constructor inherits BaseSvc's dependencies cleanly.
    class ImplicitChild extends BaseSvc {}

    // 2. Subclass with OWN @inject overrides BaseSvc's static inject cleanly.
    class OverrideChild extends BaseSvc {
      constructor(@inject(DepB) depB: DepB) {
        super(depB);
      }
    }

    // 3. Subclass with OWN params and NO own metadata must fail fast!
    class BrokenChild extends BaseSvc {
      constructor(depA: DepA, _extra: DepB) {
        super(depA);
      }
    }

    const c1 = createContainer();
    c1.register(DepA, { useClass: DepA });
    c1.register(DepB, { useClass: DepB });
    c1.register(ImplicitChild, { useClass: ImplicitChild });
    c1.register(OverrideChild, { useClass: OverrideChild });
    const compiled1 = c1.compile();
    assert.equal((compiled1.getSingleton(ImplicitChild).dep as DepA).name, 'A');
    assert.equal((compiled1.getSingleton(OverrideChild).dep as DepB).name, 'B');

    const c2 = createContainer();
    c2.register(DepA, { useClass: DepA });
    c2.register(DepB, { useClass: DepB });
    c2.register(BrokenChild, { useClass: BrokenChild });
    assert.throws(
      () => c2.compile(),
      (err: unknown) => err instanceof MissingDependencyMetadataError,
    );
  });

  it('supports ES2022 #private fields and getter/setters through delay() Proxy', () => {
    class HolderA {
      static readonly inject = [delay(() => HolderB)] as const;
      constructor(readonly b: HolderB) {}
      readSecret() {
        return this.b.secret;
      }
      writeSecret(next: string) {
        this.b.secret = next;
      }
    }

    class HolderB {
      static readonly inject = [HolderA] as const;
      #secret = 'initial-private';
      constructor(readonly a: HolderA) {}
      get secret(): string {
        return this.#secret;
      }
      set secret(v: string) {
        this.#secret = v;
      }
    }

    const c = createContainer();
    c.register(HolderA, { useClass: HolderA });
    c.register(HolderB, { useClass: HolderB });
    const compiled = c.compile();

    const a = compiled.getSingleton(HolderA);
    assert.equal(a.readSecret(), 'initial-private');
    a.writeSecret('updated-private');
    assert.equal(a.readSecret(), 'updated-private');
  });

  it('supports 7+ dependency SoA constructor thunks and 3+ Int32Array OnRequestEnd disposers in reverse topo order', () => {
    const disposed: string[] = [];

    @Service({ scope: 'request' })
    class R1 {
      onRequestEnd() {
        disposed.push('R1');
      }
    }
    @Service({ scope: 'request' })
    class R2 {
      static readonly inject = [R1] as const;
      constructor(readonly r1: R1) {}
      onRequestEnd() {
        disposed.push('R2');
      }
    }
    @Service({ scope: 'request' })
    class R3 {
      static readonly inject = [R2] as const;
      constructor(readonly r2: R2) {}
      onRequestEnd() {
        disposed.push('R3');
      }
    }
    class BigService {
      static readonly inject = ['D0', 'D1', 'D2', 'D3', R1, R2, R3] as const;
      constructor(
        readonly d0: number,
        readonly d1: number,
        readonly d2: number,
        readonly d3: number,
        readonly r1: R1,
        readonly r2: R2,
        readonly r3: R3,
      ) {}
    }

    const c = createContainer();
    c.register('D0', { useValue: 10 });
    c.register('D1', { useValue: 20 });
    c.register('D2', { useValue: 30 });
    c.register('D3', { useValue: 40 });
    c.register(R1, { useClass: R1 });
    c.register(R2, { useClass: R2 });
    c.register(R3, { useClass: R3 });
    c.register(BigService, { useClass: BigService });

    const compiled = c.compile();
    const plan = compiled.compileRoutePlan([BigService]);
    assert.equal(plan.hasDisposers, true);

    const slots = plan.createSlots();
    const svc = plan.getResolver<BigService>(BigService)(slots);
    assert.equal(svc.d0 + svc.d1 + svc.d2 + svc.d3, 100);
    assert.equal(svc.r3.r2, svc.r2);
    assert.equal(svc.r2.r1, svc.r1);

    const d = plan.disposeSlots(slots);
    assert.equal(d, undefined);
    assert.deepEqual(disposed, ['R3', 'R2', 'R1']);
  });

  it('clears slot references idempotently on disposal and supports ES2025/2026 Symbol.dispose / Symbol.asyncDispose', async () => {
    const log: string[] = [];

    @Service({ scope: 'request' })
    class SyncDisposableConn {
      [Symbol.dispose]() {
        log.push('sync-dispose');
      }
    }

    @Service({ scope: 'request' })
    class AsyncDisposableTx {
      static readonly inject = [SyncDisposableConn] as const;
      constructor(readonly conn: SyncDisposableConn) {}
      async [Symbol.asyncDispose]() {
        await Promise.resolve();
        log.push('async-dispose');
      }
    }

    @Service({ scope: 'singleton' })
    class SingletonPool implements OnShutdown {
      onShutdown() {
        log.push('pool-shutdown');
      }
    }

    const c = createContainer();
    c.register(SyncDisposableConn, { useClass: SyncDisposableConn });
    c.register(AsyncDisposableTx, { useClass: AsyncDisposableTx });
    c.register(SingletonPool, { useClass: SingletonPool });

    {
      await using compiled = c.compile();
      assert.equal(compiled.hasRequestDisposers, true);

      // 1. `await using scope` runs reverse-topo [Symbol.asyncDispose] -> [Symbol.dispose] & clears all slots!
      let escapedScope: ReturnType<typeof compiled.createRequestScope>;
      {
        await using scope = compiled.createRequestScope();
        escapedScope = scope;
        compiled.resolveInRequest(AsyncDisposableTx, scope);
        const connSlot = compiled.getSlotId(SyncDisposableConn)!;
        assert.equal(scope.has(connSlot), true);
      }
      assert.deepEqual(log, ['async-dispose', 'sync-dispose']);
      // All slot references were cleared to UNINITIALIZED (zero retention for GC/RSS)!
      assert.equal(escapedScope.has(compiled.getSlotId(SyncDisposableConn)!), false);
      assert.equal(escapedScope.has(compiled.getSlotId(AsyncDisposableTx)!), false);

      // 2. Second disposeRequestScope call is 100% idempotent (never double-disposes)!
      await compiled.disposeRequestScope(escapedScope);
      assert.deepEqual(log, ['async-dispose', 'sync-dispose']);
    }

    // Exiting `await using compiled` automatically triggered singleton OnShutdown!
    assert.deepEqual(log, ['async-dispose', 'sync-dispose', 'pool-shutdown']);
  });

  it('hoists 2 shared request diamonds into CPU stack registers (Plan B-SSA-2: mode=tree, slotCount=0)', () => {
    let authInst = 0;
    let loggerInst = 0;

    @Service({ scope: 'request' })
    class ReqAuth {
      readonly id = ++authInst;
    }

    @Service({ scope: 'request' })
    class ReqLogger {
      static readonly inject = [ReqAuth] as const;
      readonly id = ++loggerInst;
      constructor(readonly auth: ReqAuth) {}
    }

    @Service({ scope: 'request' })
    class OrdersSvc {
      static readonly inject = [ReqAuth, ReqLogger] as const;
      constructor(
        readonly auth: ReqAuth,
        readonly logger: ReqLogger,
      ) {}
    }

    @Service({ scope: 'request' })
    class BillingSvc {
      static readonly inject = [ReqLogger, ReqAuth] as const;
      constructor(
        readonly logger: ReqLogger,
        readonly auth: ReqAuth,
      ) {}
    }

    class DualDiamondCtrl {
      static readonly inject = [OrdersSvc, BillingSvc] as const;
      constructor(
        readonly orders: OrdersSvc,
        readonly billing: BillingSvc,
      ) {}
    }

    const c = createContainer();
    c.register(ReqAuth, { useClass: ReqAuth });
    c.register(ReqLogger, { useClass: ReqLogger });
    c.register(OrdersSvc, { useClass: OrdersSvc });
    c.register(BillingSvc, { useClass: BillingSvc });
    c.register(DualDiamondCtrl, { useClass: DualDiamondCtrl });

    const compiled = c.compile();
    const plan = compiled.compileRoutePlan([DualDiamondCtrl]);

    // Both shared diamonds hoisted onto stack registers (reg0, reg1) -> ZERO slots[] heap array!
    assert.equal(plan.mode, 'tree');
    assert.equal(plan.slotCount, 0);

    const resolve = plan.getResolver<DualDiamondCtrl>(DualDiamondCtrl);
    const r1 = resolve();
    assert.equal(r1.orders.auth, r1.billing.auth);
    assert.equal(r1.orders.logger, r1.billing.logger);
    assert.equal(r1.orders.logger.auth, r1.orders.auth);
    assert.equal(authInst, 1);
    assert.equal(loggerInst, 1);

    // Next request gets fresh isolated instances without mutating previous request!
    const r2 = resolve();
    assert.notEqual(r2.orders.auth, r1.orders.auth);
    assert.notEqual(r2.orders.logger, r1.orders.logger);
    assert.equal(r2.orders.auth, r2.billing.auth);
    assert.equal(r2.orders.logger, r2.billing.logger);
    assert.equal(authInst, 2);
    assert.equal(loggerInst, 2);
  });

  it('unifies singleton instances across pre-compile resolve(), compile(), and CONTAINER factories (C-3)', () => {
    let constructs = 0;
    @Service({ scope: 'singleton' })
    class SharedConfig {
      readonly id = ++constructs;
    }
    const VIA_CONTAINER = Symbol('VIA_CONTAINER');

    const c = createContainer();
    c.register(SharedConfig, { useClass: SharedConfig });
    const preResolved = c.resolve(SharedConfig);

    c.register(
      VIA_CONTAINER,
      {
        inject: [CONTAINER],
        useFactory: (ctr) => (ctr as Container).resolve(SharedConfig),
      },
      { scope: 'request' },
    );

    const compiled = c.compile();
    assert.equal(compiled.getSingleton(SharedConfig), preResolved);
    assert.equal(constructs, 1);

    const scope = compiled.createRequestScope();
    const resolvedViaFactory = compiled.resolveInRequest(VIA_CONTAINER, scope);
    assert.equal(resolvedViaFactory, preResolved);
    assert.equal(constructs, 1);
  });

  it('rejects async useFactory in request/transient scope at compile() and runtime (C-5)', () => {
    const cAsync = createContainer();
    cAsync.register('ASYNC_REQ', { useFactory: async () => 'nope' }, { scope: 'request' });
    assert.throws(
      () => cAsync.compile(),
      (err: unknown) => err instanceof InvalidProviderError,
    );

    const cThenable = createContainer();
    cThenable.register('PROMISE_REQ', { useFactory: () => Promise.resolve('nope') }, { scope: 'request' });
    const compiled = cThenable.compile();
    const scope = compiled.createRequestScope();
    assert.throws(
      () => compiled.resolveInRequest('PROMISE_REQ', scope),
      (err: unknown) => err instanceof InvalidProviderError,
    );
  });

  it('disposes transient services & surfaces SuppressedError when block and disposal both throw (C-4)', async () => {
    const events: string[] = [];

    @Service({ scope: 'transient' })
    class TransientHandle {
      static seq = 0;
      readonly id = ++TransientHandle.seq;
      onRequestEnd() {
        events.push(`transient:${this.id}`);
      }
    }

    @Service({ scope: 'request' })
    class FailingResource {
      static readonly inject = [TransientHandle] as const;
      constructor(readonly t: TransientHandle) {}
      onRequestEnd() {
        events.push('req-fail');
        throw new Error('dispose failed');
      }
    }

    const c = createContainer();
    c.register(TransientHandle, { useClass: TransientHandle });
    c.register(FailingResource, { useClass: FailingResource });

    const compiled = c.compile();
    assert.equal(compiled.hasRequestDisposers, true);

    assert.throws(
      () => {
        using scope = compiled.createRequestScope();
        compiled.resolveInRequest(FailingResource, scope);
        throw new Error('handler failed');
      },
      (err: unknown) =>
        typeof SuppressedError === 'function'
          ? err instanceof SuppressedError &&
            (err.error as Error).message === 'dispose failed' &&
            (err.suppressed as Error).message === 'handler failed'
          : err instanceof Error,
    );

    assert.deepEqual(events, ['req-fail', 'transient:1']);
  });

  it('throws CircularDependencyError for eager singleton delay() access, caches method bindings, and guards post-disposal proxies (H-1 / H-3)', () => {
    class EagerSingleA {
      static readonly inject = [delay(() => EagerSingleB)] as const;
      constructor(readonly b: EagerSingleB) {
        void b.ping();
      }
    }
    class EagerSingleB {
      static readonly inject = [EagerSingleA] as const;
      constructor(readonly a: EagerSingleA) {}
      ping() {
        return 'pong';
      }
    }

    const c1 = createContainer();
    c1.register(EagerSingleA, { useClass: EagerSingleA });
    c1.register(EagerSingleB, { useClass: EagerSingleB });
    assert.throws(
      () => c1.compile(),
      (err: unknown) => err instanceof CircularDependencyError,
    );

    // Request delay(): stable bound method reference + post-disposal guard for both proxy & CONTAINER view
    class ReqNodeA {
      static readonly inject = [delay(() => ReqNodeB)] as const;
      constructor(readonly b: ReqNodeB) {}
    }
    class ReqNodeB {
      static readonly inject = [ReqNodeA] as const;
      constructor(readonly a: ReqNodeA) {}
      ping() {
        return 'ok';
      }
    }
    const LEAKED_CONTAINER = Symbol('LEAKED_CONTAINER');
    const c2 = createContainer();
    c2.register(ReqNodeA, { useClass: ReqNodeA }, { scope: 'request' });
    c2.register(ReqNodeB, { useClass: ReqNodeB }, { scope: 'request' });
    c2.register(
      LEAKED_CONTAINER,
      {
        inject: [CONTAINER],
        useFactory: (ctr) => ctr,
      },
      { scope: 'request' },
    );

    const compiled2 = c2.compile();
    const scope = compiled2.createRequestScope();
    const a = compiled2.resolveInRequest(ReqNodeA, scope);
    assert.equal(a.b.ping === a.b.ping, true);
    assert.equal(a.b.ping(), 'ok');

    const leaked = compiled2.resolveInRequest<Container>(LEAKED_CONTAINER, scope);
    compiled2.disposeRequestScope(scope);

    assert.throws(
      () => leaked.resolve(ReqNodeA),
      (err: unknown) => err instanceof DIError && err.code === 'DI_SCOPE_DISPOSED',
    );
    assert.throws(
      () => a.b.ping(),
      (err: unknown) => err instanceof DIError && err.code === 'DI_SCOPE_DISPOSED',
    );
  });

  it('injects active Container view into singleton and request-scoped useClass via static inject', async () => {
    const c = createContainer();
    c.register('CFG', { useValue: 'v4' });

    class SingletonCtrl {
      static readonly inject = [CONTAINER] as const;
      constructor(readonly ctr: Container) {}
    }

    class PairCtrl {
      static readonly inject = [CONTAINER, 'CFG'] as const;
      constructor(
        readonly ctr: Container,
        readonly cfg: string,
      ) {}
    }

    @Service({ scope: 'request' })
    class ReqWithContainer {
      static readonly inject = [CONTAINER] as const;
      constructor(readonly ctr: Container) {}
    }

    c.register(SingletonCtrl, { useClass: SingletonCtrl });
    c.register(PairCtrl, { useClass: PairCtrl });
    c.register(ReqWithContainer, { useClass: ReqWithContainer });

    const compiled = c.compile();
    const s1 = compiled.getSingleton(SingletonCtrl);
    assert.equal(typeof s1.ctr.resolve, 'function');
    assert.equal(s1.ctr.resolve('CFG'), 'v4');

    const s2 = compiled.getSingleton(PairCtrl);
    assert.equal(s2.cfg, 'v4');
    assert.equal(s2.ctr.resolve('CFG'), 'v4');

    const scope = compiled.createRequestScope();
    const reqInst = compiled.resolveInRequest(ReqWithContainer, scope);
    assert.equal(reqInst.ctr.resolve('CFG'), 'v4');
    assert.equal(reqInst.ctr.resolve(ReqWithContainer), reqInst);

    const plan = compiled.compileRoutePlan([ReqWithContainer]);
    const slots = plan.createSlots();
    const planned = plan.getResolver<ReqWithContainer>(ReqWithContainer)(slots);
    assert.equal(planned.ctr.resolve('CFG'), 'v4');
    assert.equal(planned.ctr.resolve(ReqWithContainer), planned);

    await compiled.disposeRequestScope(scope);
    await plan.disposeSlots(slots);
  });
});




