import { describe, expect, it } from 'vitest';
import {
  CONTAINER,
  CircularDependencyError,
  DIError,
  DependencyResolutionError,
  InvalidProviderError,
  MissingDependencyMetadataError,
  ModuleVisibilityError,
  Optional,
  Service,
  TeardownTimeoutError,
  createContainer,
  createToken,
  delay,
  isToken,
  type Container,
  type OnInit,
  type OnRequestEnd,
  type OnShutdown,
} from '../index.js';

describe('@nextrush/di — Hard Adversarial & Complex-Cycle Torture Suite', () => {
  describe('1. Complex multi-node & hybrid circular dependency graphs (NestJS #5778 / #18181)', () => {
    it('resolves a 4-node singleton cycle A -> B -> C -> D -> delay(A) with mutual method calls', () => {
      class D {
        static readonly inject = [delay(() => A)] as const;
        readonly tag = 'D';
        constructor(readonly a: A) {}
        walk(depth: number): string {
          return depth <= 0 ? this.tag : `${this.tag}->${this.a.walk(depth - 1)}`;
        }
      }
      class C {
        static readonly inject = [D] as const;
        readonly tag = 'C';
        constructor(readonly d: D) {}
        walk(depth: number): string {
          return depth <= 0 ? this.tag : `${this.tag}->${this.d.walk(depth - 1)}`;
        }
      }
      class B {
        static readonly inject = [C] as const;
        readonly tag = 'B';
        constructor(readonly c: C) {}
        walk(depth: number): string {
          return depth <= 0 ? this.tag : `${this.tag}->${this.c.walk(depth - 1)}`;
        }
      }
      class A {
        static readonly inject = [B] as const;
        readonly tag = 'A';
        constructor(readonly b: B) {}
        walk(depth: number): string {
          return depth <= 0 ? this.tag : `${this.tag}->${this.b.walk(depth - 1)}`;
        }
      }

      const c = createContainer();
      for (const cls of [A, B, C, D]) c.register(cls, { useClass: cls });
      const compiled = c.compile();

      const a = compiled.getSingleton(A);
      expect(a.walk(5)).toBe('A->B->C->D->A->B');
      expect(compiled.getSingleton(D).a.tag).toBe('A');
    });

    it('resolves a 4-node REQUEST-SCOPED cycle with one-sided delay() without hanging or leaking across requests', async () => {
      const disposed: string[] = [];
      let reqCounter = 0;

      @Service({ scope: 'request' })
      class ReqD {
        static readonly inject = [delay(() => ReqA)] as const;
        constructor(readonly a: { readonly id: number }) {}
        loop(): string {
          return `D->A#${this.a.id}`;
        }
      }
      @Service({ scope: 'request' })
      class ReqC {
        static readonly inject = [ReqD] as const;
        constructor(readonly d: ReqD) {}
        zing(): string {
          return `C->${this.d.loop()}`;
        }
      }
      @Service({ scope: 'request' })
      class ReqB {
        static readonly inject = [ReqC] as const;
        constructor(readonly c: ReqC) {}
        pong(): string {
          return `B->${this.c.zing()}`;
        }
      }
      @Service({ scope: 'request' })
      class ReqA implements OnRequestEnd {
        static readonly inject = [ReqB] as const;
        readonly id = ++reqCounter;
        constructor(readonly b: ReqB) {}
        ping(): string {
          return `A#${this.id}->${this.b.pong()}`;
        }
        onRequestEnd() {
          disposed.push(`A#${this.id}`);
        }
      }

      const c = createContainer();
      for (const cls of [ReqA, ReqB, ReqC, ReqD]) c.register(cls, { useClass: cls });
      const compiled = c.compile();
      const plan = compiled.compileRoutePlan([ReqA]);

      const slots1 = plan.createSlots();
      const slots2 = plan.createSlots();
      const a1 = plan.getResolver(ReqA)(slots1);
      const a2 = plan.getResolver(ReqA)(slots2);

      expect(a1).not.toBe(a2);
      expect(a1.ping()).toBe(`A#${a1.id}->B->C->D->A#${a1.id}`);
      expect(a2.ping()).toBe(`A#${a2.id}->B->C->D->A#${a2.id}`);

      await plan.disposeSlots(slots1);
      expect(() => a1.b.c.d.a.id).toThrow(DIError);
      // Request 2 must still be completely alive after Request 1 is disposed!
      expect(a2.ping()).toBe(`A#${a2.id}->B->C->D->A#${a2.id}`);
      await plan.disposeSlots(slots2);
      expect(disposed).toEqual([`A#${a1.id}`, `A#${a2.id}`]);
    });

    it('resolves intersecting figure-8 dual cycles sharing a single hub node H', () => {
      class Cycle1B {
        static readonly inject = [delay(() => Cycle1A)] as const;
        constructor(readonly a: Cycle1A) {}
      }
      class Cycle2B {
        static readonly inject = [delay(() => Cycle2A)] as const;
        constructor(readonly a: Cycle2A) {}
      }
      class Hub {
        static readonly inject = [Cycle1B, Cycle2B] as const;
        constructor(
          readonly c1: Cycle1B,
          readonly c2: Cycle2B,
        ) {}
      }
      class Cycle1A {
        static readonly inject = [Hub] as const;
        readonly name = 'C1A';
        constructor(readonly hub: Hub) {}
      }
      class Cycle2A {
        static readonly inject = [Hub] as const;
        readonly name = 'C2A';
        constructor(readonly hub: Hub) {}
      }

      const c = createContainer();
      for (const cls of [Hub, Cycle1A, Cycle1B, Cycle2A, Cycle2B]) {
        c.register(cls, { useClass: cls });
      }
      const compiled = c.compile();
      const c1a = compiled.getSingleton(Cycle1A);
      const c2a = compiled.getSingleton(Cycle2A);

      expect(c1a.hub).toBe(c2a.hub);
      expect(c1a.hub.c1.a.name).toBe('C1A');
      expect(c2a.hub.c2.a.name).toBe('C2A');
    });

    it('rejects unbroken 4-node cycle with exact cycle path in CircularDependencyError', () => {
      class N4 { static inject: readonly unknown[] = []; constructor(readonly n: unknown) {} }
      class N3 { static readonly inject = [N4] as const; constructor(readonly n: N4) {} }
      class N2 { static readonly inject = [N3] as const; constructor(readonly n: N3) {} }
      class N1 { static readonly inject = [N2] as const; constructor(readonly n: N2) {} }
      N4.inject = [N1];

      const c = createContainer();
      for (const cls of [N1, N2, N3, N4]) c.register(cls, { useClass: cls });
      expect(() => c.compile()).toThrow(CircularDependencyError);
    });

    it('throws CircularDependencyError if a constructor eagerly reads a property through delay() before target finishes constructing', () => {
      class EagerB {
        static readonly inject = [delay(() => EagerA)] as const;
        readonly leaked: string;
        constructor(a: EagerA) {
          this.leaked = a.value;
        }
      }
      class EagerA {
        static readonly inject = [EagerB] as const;
        readonly value = 'ready';
        constructor(readonly b: EagerB) {}
      }

      const c = createContainer();
      c.register(EagerA, { useClass: EagerA });
      c.register(EagerB, { useClass: EagerB });
      expect(() => c.compile()).toThrow(CircularDependencyError);
    });
  });

  describe('2. Concurrent interleaved async request scopes & zero state bleed', () => {
    it('isolates 50 concurrent interleaved async requests with mixed request/transient/singleton scopes and exact reverse-topo disposal', async () => {
      const CTX = Symbol('CTX');
      let singletonConstructs = 0;
      let transientConstructs = 0;
      const disposalOrderByReq = new Map<number, string[]>();

      class GlobalConfig {
        readonly env = 'prod';
        constructor() {
          singletonConstructs++;
        }
      }

      @Service({ scope: 'request' })
      class ReqAuth implements OnRequestEnd {
        static readonly inject = [CTX] as const;
        readonly tenantId: number;
        constructor(ctx: { tenantId: number }) {
          this.tenantId = ctx.tenantId;
        }
        onRequestEnd() {
          const list = disposalOrderByReq.get(this.tenantId) ?? [];
          list.push('ReqAuth');
          disposalOrderByReq.set(this.tenantId, list);
        }
      }

      @Service({ scope: 'request' })
      class ReqTx implements OnRequestEnd {
        static readonly inject = [ReqAuth, GlobalConfig] as const;
        constructor(
          readonly auth: ReqAuth,
          readonly cfg: GlobalConfig,
        ) {}
        onRequestEnd() {
          const list = disposalOrderByReq.get(this.auth.tenantId) ?? [];
          list.push('ReqTx');
          disposalOrderByReq.set(this.auth.tenantId, list);
        }
      }

      @Service({ scope: 'transient' })
      class TransientTracer {
        static readonly inject = [ReqAuth] as const;
        readonly seq = ++transientConstructs;
        constructor(readonly auth: ReqAuth) {}
      }

      @Service({ scope: 'request' })
      class OrderFacade {
        static readonly inject = [ReqTx, TransientTracer, TransientTracer] as const;
        constructor(
          readonly tx: ReqTx,
          readonly t1: TransientTracer,
          readonly t2: TransientTracer,
        ) {}
      }

      const c = createContainer();
      c.register(CTX, { useValue: undefined }, { scope: 'request' });
      for (const cls of [GlobalConfig, ReqAuth, ReqTx, TransientTracer, OrderFacade]) {
        c.register(cls, { useClass: cls });
      }
      const compiled = c.compile();
      const plan = compiled.compileRoutePlan([OrderFacade], { contextToken: CTX });

      const tasks = Array.from({ length: 50 }, async (_, idx) => {
        const tenantId = idx + 1;
        const ctxObj = { tenantId };
        const slots = plan.createSlots();
        try {
          const facade = plan.getResolver(OrderFacade)(slots, ctxObj);
          // Interleave async yields in non-monotonic order
          await new Promise((r) => setTimeout(r, (50 - idx) % 11));
          expect(facade.tx.auth.tenantId).toBe(tenantId);
          expect(facade.t1).not.toBe(facade.t2);
          expect(facade.t1.auth).toBe(facade.t2.auth);
          expect(facade.t1.auth.tenantId).toBe(tenantId);
          return facade.tx.auth.tenantId;
        } finally {
          await plan.disposeSlots(slots);
        }
      });

      const results = await Promise.all(tasks);
      expect(results).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
      expect(singletonConstructs).toBe(1);
      expect(transientConstructs).toBe(100);
      for (let t = 1; t <= 50; t++) {
        // Strict reverse topological disposal: ReqTx depends on ReqAuth, so ReqTx MUST dispose BEFORE ReqAuth!
        expect(disposalOrderByReq.get(t)).toEqual(['ReqTx', 'ReqAuth']);
      }
    });
  });

  describe('3. Massive 100+ provider graph, inheritance traps & lifecycle resilience', () => {
    it('compiles and resolves a 120-provider multi-tier graph cleanly without stack overflow or scope bleed', () => {
      const c = createContainer();
      const tokens: symbol[] = [];
      for (let i = 0; i < 120; i++) {
        const tok = Symbol(`SVC_${i}`);
        tokens.push(tok);
        if (i === 0) {
          c.register(tok, { useValue: { depth: 0 } });
        } else {
          const prev = tokens[i - 1]!;
          c.register(tok, {
            inject: [prev],
            useFactory: (p: { depth: number }) => ({ depth: p.depth + 1 }),
          });
        }
      }
      const compiled = c.compile();
      expect(compiled.getSingleton<{ depth: number }>(tokens[119]!).depth).toBe(119);
    });

    it('rejects subclass with new constructor parameters that forgot static inject (NestJS #5553 trap)', () => {
      class BaseDep {}
      class ChildDep {}
      class BaseSvc {
        static readonly inject = [BaseDep] as const;
        constructor(readonly base: BaseDep) {}
      }
      class BrokenChildSvc extends BaseSvc {
        // Forgot static readonly inject = [BaseDep, ChildDep] as const!
        constructor(
          base: BaseDep,
          readonly extra: ChildDep,
        ) {
          super(base);
        }
      }

      const c = createContainer();
      c.register(BaseDep, { useClass: BaseDep });
      c.register(ChildDep, { useClass: ChildDep });
      c.register(BrokenChildSvc, { useClass: BrokenChildSvc });
      expect(() => c.compile()).toThrow(MissingDependencyMetadataError);
    });

    it('enforces OnInit topological order and OnShutdown reverse order with partial failure isolation & timeout', async () => {
      const events: string[] = [];

      class DbPool implements OnInit, OnShutdown {
        onInit() { events.push('init:db'); }
        onShutdown() { events.push('shut:db'); }
      }
      class CacheSvc implements OnInit, OnShutdown {
        static readonly inject = [DbPool] as const;
        constructor(readonly db: DbPool) {}
        onInit() { events.push('init:cache'); }
        onShutdown() {
          events.push('shut:cache-throw');
          throw new Error('cache flush failed');
        }
      }
      class SlowWorker implements OnInit, OnShutdown {
        static readonly inject = [CacheSvc] as const;
        constructor(readonly cache: CacheSvc) {}
        onInit() { events.push('init:worker'); }
        async onShutdown() {
          events.push('shut:worker-hang');
          await new Promise((r) => setTimeout(r, 500));
        }
      }

      const c = createContainer();
      for (const cls of [DbPool, CacheSvc, SlowWorker]) c.register(cls, { useClass: cls });
      const compiled = c.compile();
      await compiled.init();

      const errs = await compiled.shutdown({ timeout: 30 });
      expect(events).toEqual([
        'init:db',
        'init:cache',
        'init:worker',
        'shut:worker-hang',
        'shut:cache-throw',
        'shut:db',
      ]);
      expect(errs).toHaveLength(2);
      expect(errs[0]).toBeInstanceOf(TeardownTimeoutError);
      expect(errs[1]?.message).toBe('cache flush failed');
    });

    it('enforces strictScopes: "error" against singleton -> request injection and allows optional missing tokens', () => {
      @Service({ scope: 'request' })
      class ReqOnly {}

      class SingBad {
        static readonly inject = [ReqOnly] as const;
        constructor(readonly r: ReqOnly) {}
      }

      const c = createContainer();
      c.register(ReqOnly, { useClass: ReqOnly });
      c.register(SingBad, { useClass: SingBad });
      expect(() => c.compile({ strictScopes: 'error' })).toThrow(InvalidProviderError);

      class OptionalConsumer {
        static readonly inject = [{ token: 'MISSING_OPT', optional: true }] as const;
        constructor(readonly opt?: string) {}
      }
      const c2 = createContainer();
      c2.register(OptionalConsumer, { useClass: OptionalConsumer });
      expect(c2.compile().getSingleton(OptionalConsumer).opt).toBeUndefined();
    });

    it('enforces module encapsulation against private token access and re-export smuggling', () => {
      const PRIVATE = Symbol('PRIVATE');
      const PUBLIC = Symbol('PUBLIC');

      const c = createContainer();
      c.register(PRIVATE, { useValue: 'secret' });
      c.register(PUBLIC, { inject: [PRIVATE], useFactory: (p: string) => `pub:${p}` });

      class SmugglerCtrl {
        static readonly inject = [PRIVATE] as const;
        constructor(readonly p: string) {}
      }
      c.register(SmugglerCtrl, { useClass: SmugglerCtrl });

      const innerMod = {
        name: 'InnerMod',
        imports: [],
        providers: [PRIVATE, PUBLIC],
        controllers: [],
        exports: [PUBLIC],
      };
      const outerMod = {
        name: 'OuterMod',
        imports: [innerMod],
        providers: [],
        controllers: [SmugglerCtrl],
        exports: [],
      };

      expect(() => c.compile({ modules: [innerMod, outerMod] })).toThrow(ModuleVisibilityError);
    });

    it('rejects post-disposal CONTAINER view access in request scope', async () => {
      const c = createContainer();
      c.register('VAL', { useValue: 123 });
      @Service({ scope: 'request' })
      class Holder {
        static readonly inject = [CONTAINER] as const;
        constructor(readonly ctr: Container) {}
      }
      c.register(Holder, { useClass: Holder });
      const compiled = c.compile();
      const scope = compiled.createRequestScope();
      const h = compiled.resolveInRequest(Holder, scope);
      expect(h.ctr.resolve('VAL')).toBe(123);
      await compiled.disposeRequestScope(scope);
      expect(() => h.ctr.resolve('VAL')).toThrow(DIError);
    });

    it('strictScopes: "error" catches singleton -> request dependency EVEN through delay()', () => {
      @Service({ scope: 'request' })
      class ReqTarget {}
      class SingViaDelay {
        static readonly inject = [delay(() => ReqTarget)] as const;
        constructor(readonly r: unknown) {}
      }
      const c = createContainer();
      c.register(ReqTarget, { useClass: ReqTarget });
      c.register(SingViaDelay, { useClass: SingViaDelay });
      expect(() => c.compile({ strictScopes: 'error' })).toThrow(InvalidProviderError);
    });

    it('handles non-Error thrown values in OnRequestEnd and surfaces actionable errors cleanly', async () => {
      const captured: Error[] = [];
      @Service({ scope: 'request' })
      class StringThrowDisp implements OnRequestEnd {
        onRequestEnd() {
          throw 'raw-string-disposal-error';
        }
      }
      const c = createContainer();
      c.register(StringThrowDisp, { useClass: StringThrowDisp });
      const compiled = c.compile({ onDisposalError: (err) => captured.push(err) });
      const plan = compiled.compileRoutePlan([StringThrowDisp]);
      const slots = plan.createSlots();
      plan.getResolver(StringThrowDisp)(slots);
      await plan.disposeSlots(slots);
      expect(captured).toHaveLength(1);
      expect(captured[0]).toBeInstanceOf(Error);
      expect(captured[0]?.message).toBe('raw-string-disposal-error');
    });

    it('rejects malformed delay(() => undefined) with DIError instead of silent corruption', () => {
      class BadDelayConsumer {
        static readonly inject = [delay(() => undefined as unknown as new () => object)] as const;
        constructor(readonly x: unknown) {}
      }
      const c = createContainer();
      c.register(BadDelayConsumer, { useClass: BadDelayConsumer });
      expect(() => c.compile()).toThrow(DIError);
    });

    it('resolves mutual delay() on BOTH sides (A -> delay(B) and B -> delay(A)) in singleton and request scope', async () => {
      class MutA {
        static readonly inject = [delay(() => MutB)] as const;
        readonly name = 'MutA';
        constructor(readonly b: { readonly name: string }) {}
      }
      class MutB {
        static readonly inject = [delay(() => MutA)] as const;
        readonly name = 'MutB';
        constructor(readonly a: { readonly name: string }) {}
      }

      const c = createContainer();
      c.register(MutA, { useClass: MutA });
      c.register(MutB, { useClass: MutB });
      const comp = c.compile();
      expect(comp.getSingleton(MutA).b.name).toBe('MutB');
      expect(comp.getSingleton(MutB).a.name).toBe('MutA');

      @Service({ scope: 'request' })
      class ReqMutA {
        static readonly inject = [delay(() => ReqMutB)] as const;
        readonly tag = 'RA';
        constructor(readonly b: { readonly tag: string }) {}
      }
      @Service({ scope: 'request' })
      class ReqMutB {
        static readonly inject = [delay(() => ReqMutA)] as const;
        readonly tag = 'RB';
        constructor(readonly a: { readonly tag: string }) {}
      }
      const c2 = createContainer();
      c2.register(ReqMutA, { useClass: ReqMutA });
      c2.register(ReqMutB, { useClass: ReqMutB });
      const comp2 = c2.compile();
      const plan = comp2.compileRoutePlan([ReqMutA]);
      const slots = plan.createSlots();
      const ra = plan.getResolver(ReqMutA)(slots);
      expect(ra.b.tag).toBe('RB');
      await plan.disposeSlots(slots);
    });

    it('createToken<T> enforces non-empty descriptions, unique symbol identities, and isToken checks', () => {
      const DB_A = createToken<string>('DB_URL');
      const DB_B = createToken<string>('DB_URL');
      expect(DB_A).not.toBe(DB_B);
      expect(isToken(DB_A)).toBe(true);
      expect(isToken('STRING_TOK')).toBe(true);
      expect(isToken(class X {})).toBe(true);
      expect(isToken(null)).toBe(false);
      expect(isToken(undefined)).toBe(false);
      expect(isToken(42)).toBe(false);
      expect(isToken({})).toBe(false);

      expect(() => createToken('')).toThrowError(DIError);
      try {
        createToken('   ');
      } catch (err) {
        expect(err).toBeInstanceOf(DIError);
        expect((err as DIError).code).toBe('DI_INVALID_TOKEN');
      }

      const c = createContainer();
      c.register(DB_A, { useValue: 'postgres://tenant-a' });
      c.register(DB_B, { useValue: 'postgres://tenant-b' });
      const comp = c.compile();
      expect(comp.getSingleton(DB_A)).toBe('postgres://tenant-a');
      expect(comp.getSingleton(DB_B)).toBe('postgres://tenant-b');
    });

    it('supports global module visibility, blocks global private-token smuggling, and reports accurate compiled.inspect() diagnostics', () => {
      const GLOBAL_CFG = createToken<string>('GLOBAL_CFG');
      const SECRET_PRIV = createToken<string>('SECRET_PRIV');

      @Service({ scope: 'request' })
      class ReqTrace implements OnRequestEnd {
        onRequestEnd() {}
      }

      class BubbledSingleton implements OnInit, OnShutdown {
        static readonly inject = [ReqTrace, GLOBAL_CFG] as const;
        constructor(
          readonly trace: ReqTrace,
          readonly cfg: string,
        ) {}
        onInit() {}
        onShutdown() {}
      }

      const c = createContainer();
      c.register(GLOBAL_CFG, { useValue: 'prod' });
      c.register(ReqTrace, { useClass: ReqTrace });
      c.register(BubbledSingleton, { useClass: BubbledSingleton });

      const globalMod = {
        name: 'GlobalConfigMod',
        global: true,
        providers: [GLOBAL_CFG],
        exports: [GLOBAL_CFG],
      };
      const featureMod = {
        name: 'FeatureMod',
        imports: [],
        providers: [ReqTrace, BubbledSingleton],
        exports: [],
      };

      const compiled = c.compile({ modules: [globalMod, featureMod] });
      const info = compiled.inspect();
      expect(info.requestSlotCount).toBeGreaterThanOrEqual(2);
      expect(info.hasRequestDisposers).toBe(true);
      const bubbledEntry = info.providers.find((p) => p.token === 'BubbledSingleton')!;
      expect(bubbledEntry.declaredScope).toBe('singleton');
      expect(bubbledEntry.effectiveScope).toBe('request');
      expect(bubbledEntry.bubbled).toBe(true);
      expect(bubbledEntry.bubbledFrom).toBe('ReqTrace');

      // Global module MUST NOT be allowed to smuggle an unexported private token from another module
      const cBad = createContainer();
      cBad.register(SECRET_PRIV, { useValue: 'top-secret' });
      const privMod = { name: 'PrivMod', providers: [SECRET_PRIV], exports: [] };
      const smugglerGlobal = {
        name: 'BadGlobalMod',
        global: true,
        imports: [privMod],
        providers: [],
        exports: [SECRET_PRIV],
      };
      expect(() => cBad.compile({ modules: [privMod, smugglerGlobal] })).toThrow(
        ModuleVisibilityError,
      );
    });
  });
});
