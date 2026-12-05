import { describe, expect, it, vi } from 'vitest';
import {
  CONTAINER,
  CircularDependencyError,
  Config,
  DIError,
  DependencyResolutionError,
  Injectable,
  InvalidProviderError,
  Optional,
  Repository,
  Service,
  TeardownTimeoutError,
  createContainer,
  delay,
  formatToken,
  getConfigPrefix,
  getOptionalParams,
  getServiceType,
  hasServiceMetadata,
  inject,
  isParameterOptional,
  registerClass,
  unwrapDelayedToken,
} from '../index.js';
import type { OnInit, OnRequestEnd, OnShutdown } from '../index.js';

describe('@nextrush/di comprehensive edge & branch coverage', () => {
  it('covers formatToken, decorators (@Config/@Injectable/Stage3), and metadata readers', () => {
    const sym = Symbol('MY_SYM');
    expect(formatToken('str')).toBe('"str"');
    expect(formatToken(sym)).toBe('Symbol(MY_SYM)');
    expect(formatToken(123)).toBe('123');
    expect(formatToken(delay(() => {
      throw new Error('boom');
    }))).toBe('delay(<Unresolved>)');

    const Anon = class {};
    Object.defineProperty(Anon, 'name', { value: '' });
    expect(formatToken(Anon)).toBe('<AnonymousClass>');
    expect(formatToken(delay(() => Anon as never))).toBe('delay(<AnonymousClass>)');

    class Cfg {}
    Config({ prefix: 'DB' })(Cfg);
    expect(hasServiceMetadata(Cfg)).toBe(true);
    expect(getServiceType(Cfg)).toBe('config');
    expect(getConfigPrefix(Cfg)).toBe('DB');

    class Inj {}
    Injectable()(Inj, { kind: 'class', name: 'Inj' });
    expect(hasServiceMetadata(Inj)).toBe(true);
    expect(getServiceType(Inj)).toBe('injectable');
    expect(hasServiceMetadata(class Plain {})).toBe(false);

    class OptTarget {
      constructor(_a: string, _b?: number) {}
    }
    Optional()(OptTarget, undefined, 1);
    expect(getOptionalParams(OptTarget)).toEqual([1]);
    expect(isParameterOptional(OptTarget, 1)).toBe(true);
    expect(isParameterOptional(OptTarget, 0)).toBe(false);

    const delayed = delay(() => Cfg);
    expect(unwrapDelayedToken(delayed)).toBe(Cfg);
  });

  it('covers container dynamic resolution, createChild, resolveAll, reset, clearInstances, and error paths', async () => {
    const c = createContainer();
    class SimpleSvc {
      val = 7;
    }
    registerClass(c, SimpleSvc);
    expect(c.isRegistered(SimpleSvc)).toBe(true);
    expect(c.resolve(SimpleSvc)).toBe(c.resolve(SimpleSvc));
    expect(await c.resolveAsync(SimpleSvc)).toBe(c.resolve(SimpleSvc));
    expect(c.resolveAll(SimpleSvc)).toHaveLength(1);
    expect(() => c.resolveAll('MISSING')).toThrow(DependencyResolutionError);
    expect(c.resolve(CONTAINER)).toBe(c);

    c.register('OPT_DEP_USER', {
      useFactory: (opt: unknown) => ({ opt }),
      inject: [{ token: 'NOT_PRESENT', optional: true }],
    });
    expect(c.resolve<{ opt: unknown }>('OPT_DEP_USER').opt).toBeUndefined();

    c.register('REQ_DEP_MISSING', {
      useFactory: (req: unknown) => ({ req }),
      inject: ['MISSING_REQ'],
    });
    expect(() => c.resolve('REQ_DEP_MISSING')).toThrow(DependencyResolutionError);

    expect(() => c.register('BAD_EMPTY' as never, {} as never)).toThrow(InvalidProviderError);
    expect(() => c.register('BAD_MULTI' as never, { useValue: 1, useFactory: () => 2 } as never)).toThrow(
      InvalidProviderError,
    );
    expect(() => c.register('BAD_CLASS' as never, { useClass: 123 as never })).toThrow(InvalidProviderError);
    expect(() => c.register('BAD_FAC' as never, { useFactory: 123 as never })).toThrow(InvalidProviderError);
    expect(() => c.register('BAD_NULL' as never, null as never)).toThrow(InvalidProviderError);

    c.clearInstances();
    const child = c.createChild();
    expect(child.isRegistered(SimpleSvc)).toBe(true);
    c.reset();
    expect(c.isRegistered(SimpleSvc)).toBe(false);

    const dynA: unknown = class {};
    const dynB: unknown = class {};
    c.register(dynA as never, { useFactory: () => ({}), inject: [dynB as never] });
    c.register(dynB as never, { useFactory: () => ({}), inject: [dynA as never] });
    expect(() => c.resolve(dynA as never)).toThrow(CircularDependencyError);

    class BadDelayTarget {}
    const c2 = createContainer();
    c2.register('PRIM', { useValue: 42 });
    c2.register('DELAY_HOST', {
      useFactory: (target: Record<string, unknown>) => target,
      inject: [delay(() => 'PRIM' as never)],
    });
    const hostProxy = c2.resolve<Record<string, unknown>>('DELAY_HOST');
    expect(() => hostProxy.x).toThrow(InvalidProviderError);
    void BadDelayTarget;
  });

  it('covers 2/3/4/5/6/7+ arity thunks and ScopedContainerView API + traps', async () => {
    const c = createContainer();
    c.register('C1', { useValue: 'v1' });
    c.register('C2', { useValue: 'v2' });
    c.register('C3', { useValue: 'v3' });
    c.register('C4', { useValue: 'v4' });
    c.register('C5', { useValue: 'v5' });
    c.register('C6', { useValue: 'v6' });

    class Svc3 {
      static readonly inject = ['C1', 'C2', 'C3'] as const;
      constructor(public a: string, public b: string, public c: string) {}
    }
    class Svc4 {
      static readonly inject = ['C1', 'C2', 'C3', 'C4'] as const;
      constructor(public a: string, public b: string, public c: string, public d: string) {}
    }
    class Svc5 {
      static readonly inject = ['C1', 'C2', 'C3', 'C4', 'C5'] as const;
      constructor(public a: string, public b: string, public c: string, public d: string, public e: string) {}
    }
    class Svc6 {
      static readonly inject = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as const;
      constructor(
        public a: string,
        public b: string,
        public c: string,
        public d: string,
        public e: string,
        public f: string,
      ) {}
    }
    class ReqLeaf {
      val = 'leaf';
    }
    Service({ scope: 'request' })(ReqLeaf);

    class ReqMix {
      static readonly inject = ['C1', ReqLeaf] as const;
      constructor(public a: string, public leaf: ReqLeaf) {}
    }
    Service({ scope: 'request' })(ReqMix);

    class ReqMixRev {
      static readonly inject = [ReqLeaf, 'C1'] as const;
      constructor(public leaf: ReqLeaf, public a: string) {}
    }
    Service({ scope: 'request' })(ReqMixRev);

    class DynViewUser {
      static readonly inject = [CONTAINER] as const;
      constructor(public view: ReturnType<typeof createContainer>) {}
    }

    c.register(Svc3, { useClass: Svc3 });
    c.register(Svc4, { useClass: Svc4 });
    c.register(Svc5, { useClass: Svc5 });
    c.register(Svc6, { useClass: Svc6 });
    c.register(ReqLeaf, { useClass: ReqLeaf }, { scope: 'request' });
    c.register(ReqMix, { useClass: ReqMix }, { scope: 'request' });
    c.register(ReqMixRev, { useClass: ReqMixRev }, { scope: 'request' });
    c.register('CTX', { useValue: 'ctx' }, { scope: 'request' });
    c.register(
      'DYN_FAC',
      {
        useFactory: (view: unknown, a: unknown, b: unknown, c3: unknown, d: unknown) => ({
          view,
          sum: `${String(a)}-${String(b)}-${String(c3)}-${String(d)}`,
        }),
        inject: [CONTAINER, 'C1', 'C2', 'C3', 'C4'],
      },
      { scope: 'request' },
    );

    const compiled = c.compile({
      entryTokens: [Svc3, Svc4, Svc5, Svc6],
    });
    expect(compiled.getSingleton(Svc3)).toEqual({ a: 'v1', b: 'v2', c: 'v3' });
    expect(compiled.getSingleton(Svc4)).toEqual({ a: 'v1', b: 'v2', c: 'v3', d: 'v4' });
    expect(compiled.getSingleton(Svc5)).toEqual({ a: 'v1', b: 'v2', c: 'v3', d: 'v4', e: 'v5' });
    expect(compiled.getSingleton(Svc6)).toEqual({ a: 'v1', b: 'v2', c: 'v3', d: 'v4', e: 'v5', f: 'v6' });

    const plan = compiled.compileRoutePlan([ReqMix, ReqMixRev, 'DYN_FAC'], {
      contextToken: 'CTX',
    });
    expect(plan.mode).toBe('full');
    const slots = plan.createSlots();
    const res = plan.getResolver<{ view: ReturnType<typeof createContainer>; sum: string }>('DYN_FAC')(
      slots,
      'ctx-val',
    );
    expect(res.sum).toBe('v1-v2-v3-v4');
    expect(res.view.isRegistered(CONTAINER)).toBe(true);
    expect(res.view.isRegistered(Svc3)).toBe(true);
    expect(res.view.isRegistered(ReqLeaf)).toBe(true);
    expect(res.view.isRegistered('UNKNOWN')).toBe(false);
    expect(res.view.resolve(Svc3)).toBe(compiled.getSingleton(Svc3));
    expect(await res.view.resolveAsync(ReqLeaf)).toBe(res.view.resolve(ReqLeaf));
    expect(res.view.resolveAll(Svc3)).toHaveLength(1);
    res.view.register('EXTRA_VIEW', { useValue: 99 });
    expect(res.view.resolve('EXTRA_VIEW')).toBe(99);
    expect(res.view.createChild().isRegistered('EXTRA_VIEW')).toBe(true);
    await res.view.bootstrap();
    expect(() => res.view.compile({ entryTokens: [] }).disposeRequestScope).toBeDefined();
    expect(() => plan.getResolver('NOT_IN_PLAN')).toThrow(DependencyResolutionError);

    await plan.disposeSlots(slots);
    expect(() => res.view.resolve(Svc3)).toThrow(DIError);
    expect(() => res.view.resolveAll(Svc3)).toThrow(DIError);
    res.view.clearInstances();
    res.view.reset();
    void DynViewUser;
  });

  it('covers RequestScope validation, delay proxy traps, and lifecycle 1/2/N disposal & timeout', async () => {
    const observer = vi.fn();

    class D1 implements OnRequestEnd {
      prop = 1;
      onRequestEnd() {
        throw new Error('d1 failed');
      }
    }
    class D2 implements OnRequestEnd {
      onRequestEnd() {
        return Promise.reject(new Error('d2 async failed'));
      }
    }
    class SymDisp implements Disposable {
      disposed = false;
      [Symbol.dispose]() {
        this.disposed = true;
        throw new Error('sym dispose err');
      }
    }
    class AsyncSymDisp implements AsyncDisposable {
      [Symbol.asyncDispose]() {
        return Promise.reject(new Error('sym async dispose err'));
      }
    }

    const c1 = createContainer();
    c1.register(SymDisp, { useClass: SymDisp }, { scope: 'request' });
    const comp1 = c1.compile({ onDisposalError: observer });
    const s1 = comp1.createRequestScope();
    s1.set(0, comp1.resolveInRequest(SymDisp, s1));
    expect(s1.has(0)).toBe(true);
    expect(s1.get(0)).toBeInstanceOf(SymDisp);
    comp1.disposeRequestScope(s1);
    expect(observer).toHaveBeenCalledTimes(1);

    const c1Throw = createContainer();
    c1Throw.register(AsyncSymDisp, { useClass: AsyncSymDisp }, { scope: 'request' });
    const comp1Async = c1Throw.compile();
    const s1Async = comp1Async.createRequestScope();
    comp1Async.resolveInRequest(AsyncSymDisp, s1Async);
    await expect(comp1Async.disposeRequestScope(s1Async)).rejects.toThrow('sym async dispose err');

    // Invalid and disposed RequestScope guards
    expect(() => comp1Async.resolveInRequest(AsyncSymDisp, null as never)).toThrow(InvalidProviderError);
    expect(() => comp1Async.resolveInRequest(AsyncSymDisp, s1Async)).toThrow(InvalidProviderError);
    expect(comp1Async.disposeRequestScope(s1Async)).toBeUndefined();
    expect(comp1Async.disposeRequestScope(null as never)).toBeUndefined();

    // Sync Symbol.dispose via scope
    const cSyncDisp = createContainer();
    cSyncDisp.register(SymDisp, { useClass: SymDisp }, { scope: 'request' });
    const compSyncDisp = cSyncDisp.compile({ onDisposalError: observer });
    const scopeSync = compSyncDisp.createRequestScope();
    compSyncDisp.resolveInRequest(SymDisp, scopeSync);
    scopeSync[Symbol.dispose]();
    scopeSync[Symbol.dispose](); // idempotent second call
    await scopeSync[Symbol.asyncDispose]();

    // 2-disposer path with both async/sync errors -> AggregateError
    const c2 = createContainer();
    c2.register(D1, { useClass: D1 }, { scope: 'request' });
    c2.register(D2, { useClass: D2 }, { scope: 'request' });
    const comp2 = c2.compile();
    const plan2 = comp2.compileRoutePlan([D1, D2]);
    const slots2 = plan2.createSlots();
    plan2.getResolver(D1)(slots2);
    plan2.getResolver(D2)(slots2);
    await expect(plan2.disposeSlots(slots2)).rejects.toThrow(AggregateError);

    // 2-disposer path where second rejects with first clean (1st async, 2nd sync)
    class AsyncFirst implements OnRequestEnd {
      async onRequestEnd() {
        await Promise.resolve();
        throw new Error('first async fail');
      }
    }
    class SyncSecond implements OnRequestEnd {
      onRequestEnd() {
        throw new Error('second sync fail');
      }
    }
    const c2b = createContainer();
    c2b.register(AsyncFirst, { useClass: AsyncFirst }, { scope: 'request' });
    c2b.register(SyncSecond, { useClass: SyncSecond }, { scope: 'request' });
    const comp2b = c2b.compile();
    const scope2b = comp2b.createRequestScope();
    comp2b.resolveInRequest(AsyncFirst, scope2b);
    comp2b.resolveInRequest(SyncSecond, scope2b);
    await expect(comp2b.disposeRequestScope(scope2b)).rejects.toThrow(AggregateError);

    // Transient async & failing disposers drained on disposal
    const transientCleaned: string[] = [];
    class TransDisp implements OnRequestEnd {
      onRequestEnd() {
        transientCleaned.push('sync');
      }
    }
    class TransAsync implements OnRequestEnd {
      async onRequestEnd() {
        await Promise.resolve();
        transientCleaned.push('async');
        throw new Error('trans async err');
      }
    }
    const cTrans = createContainer();
    cTrans.register(TransDisp, { useClass: TransDisp }, { scope: 'transient' });
    cTrans.register(TransAsync, { useClass: TransAsync }, { scope: 'transient' });
    cTrans.register(D1, { useClass: D1 }, { scope: 'request' });
    const compTrans = cTrans.compile();
    const planTrans = compTrans.compileRoutePlan([TransDisp, TransAsync, D1]);
    const slotsTrans = planTrans.createSlots();
    planTrans.getResolver(TransDisp)(slotsTrans);
    planTrans.getResolver(TransAsync)(slotsTrans);
    planTrans.getResolver(D1)(slotsTrans);
    await expect(planTrans.disposeSlots(slotsTrans)).rejects.toThrow(AggregateError);
    expect(transientCleaned).toContain('async');

    // Request-scoped delay proxy traps (`set`, `has`, `ownKeys`, `getOwnPropertyDescriptor`, `getPrototypeOf`)
    class NodeA {
      static readonly inject = [delay(() => NodeB)] as const;
      val = 10;
      constructor(public b: NodeB) {}
    }
    class NodeB {
      static readonly inject = [NodeA] as const;
      flag = true;
      constructor(public a: NodeA) {}
    }
    const cCycle = createContainer();
    cCycle.register(NodeA, { useClass: NodeA }, { scope: 'request' });
    cCycle.register(NodeB, { useClass: NodeB }, { scope: 'request' });
    const compCycle = cCycle.compile();
    const planCycle = compCycle.compileRoutePlan([NodeA]);
    const cycleSlots = planCycle.createSlots();
    const nodeA = planCycle.getResolver<NodeA>(NodeA)(cycleSlots);
    expect('flag' in nodeA.b).toBe(true);
    nodeA.b.flag = false;
    expect(nodeA.b.flag).toBe(false);
    expect(Reflect.ownKeys(nodeA.b)).toContain('flag');
    expect(Reflect.getOwnPropertyDescriptor(nodeA.b, 'flag')).toBeDefined();
    expect(Reflect.getPrototypeOf(nodeA.b)).toBe(NodeB.prototype);
    compCycle.disposeRequestScope({ slots: cycleSlots, get: () => undefined, set: () => {}, has: () => false, [Symbol.dispose]: () => {}, [Symbol.asyncDispose]: async () => {} });

    // Singleton OnInit / OnShutdown timeout -> TeardownTimeoutError & Symbol.asyncDispose
    class SlowShutdown implements OnInit, OnShutdown {
      inited = false;
      onInit() {
        this.inited = true;
      }
      onShutdown() {
        return new Promise<void>(() => {}); // never resolves
      }
    }
    class FailingShutdown implements OnShutdown {
      onShutdown() {
        throw new Error('shutdown fail');
      }
    }
    const cShut = createContainer();
    cShut.register(SlowShutdown, { useClass: SlowShutdown });
    cShut.register(FailingShutdown, { useClass: FailingShutdown });
    const compShut = cShut.compile();
    expect(compShut.hasLifecycleHooks).toBe(true);
    await compShut.init();
    expect(compShut.getSingleton(SlowShutdown).inited).toBe(true);
    const errs = await compShut.shutdown({ timeout: 20 });
    expect(errs.some((e) => e instanceof TeardownTimeoutError)).toBe(true);
    expect(errs.some((e) => e.message === 'shutdown fail')).toBe(true);
    expect(Repository).toBeTypeOf('function');
    expect(inject).toBeTypeOf('function');
  });

  it('covers Plan B-SSA-1/2 + 2..7+ arity request thunks, getResolver/getRawResolver, and 1/3+ async disposal paths', async () => {
    const c = createContainer();
    c.register('S1', { useValue: 's1' });
    c.register('S2', { useValue: 's2' });
    c.register('CTX', { useValue: 'ctx' }, { scope: 'request' });
    class RHoist0 {
      tag = 'h0';
    }
    class RHoist1 {
      static readonly inject = ['R_HOIST0'] as const;
      tag: string;
      constructor(h0: { tag: string }) {
        this.tag = `${h0.tag}+h1`;
      }
    }
    c.register('R_HOIST0', { useClass: RHoist0 }, { scope: 'request' });
    c.register('R_HOIST1', { useClass: RHoist1 }, { scope: 'request' });

    class RLeafA {
      static readonly inject = ['R_HOIST0', 'R_HOIST1'] as const;
      constructor(public h0: unknown, public h1: unknown) {}
    }
    class RLeafB {
      static readonly inject = ['R_HOIST1', 'R_HOIST0'] as const;
      constructor(public h1: unknown, public h0: unknown) {}
    }
    class RWithConst {
      static readonly inject = ['S1', 'CTX', 'R_HOIST0'] as const;
      constructor(public s1: string, public ctx: unknown, public h0: unknown) {}
    }
    class RConstCtx {
      static readonly inject = ['S1', 'CTX'] as const;
      constructor(public s1: string, public ctx: unknown) {}
    }
    class RCtxConst {
      static readonly inject = ['CTX', 'S1'] as const;
      constructor(public ctx: unknown, public s1: string) {}
    }
    class RConstReg0 {
      static readonly inject = ['S1', 'R_HOIST0'] as const;
      constructor(public s1: string, public h0: unknown) {}
    }
    class RReg0Const {
      static readonly inject = ['R_HOIST0', 'S1'] as const;
      constructor(public h0: unknown, public s1: string) {}
    }
    class R7Deps {
      static readonly inject = ['S1', 'CTX', 'R_HOIST0', 'R_HOIST1', 'S2', 'CTX', 'R_HOIST0'] as const;
      constructor(
        public a: unknown,
        public b: unknown,
        public c1: unknown,
        public d: unknown,
        public e: unknown,
        public f: unknown,
        public g: unknown,
      ) {}
    }
    class RRootSsa2 {
      static readonly inject = [
        RLeafA,
        RLeafB,
        RWithConst,
        RConstCtx,
        RCtxConst,
        RConstReg0,
        RReg0Const,
        R7Deps,
      ] as const;
      constructor(
        public la: RLeafA,
        public lb: RLeafB,
        public wc: RWithConst,
        public cc: RConstCtx,
        public x2: RCtxConst,
        public x3: RConstReg0,
        public x4: RReg0Const,
        public x7: R7Deps,
      ) {}
    }

    for (const cls of [RLeafA, RLeafB, RWithConst, RConstCtx, RCtxConst, RConstReg0, RReg0Const, R7Deps, RRootSsa2]) {
      c.register(cls, { useClass: cls }, { scope: 'request' });
    }
    // Singletons & request factories of various arities
    c.register('F0', { useFactory: () => 0 });
    c.register('F1', { useFactory: (a: unknown) => a, inject: ['S1'] });
    c.register('F2', { useFactory: (a: unknown, b: unknown) => [a, b], inject: ['S1', 'S2'] });
    c.register('F3', { useFactory: (a: unknown, b: unknown, ctx: unknown) => [a, b, ctx], inject: ['S1', 'S2', 'CTX'] }, { scope: 'request' });
    c.register('F4', { useFactory: (a: unknown, b: unknown, c1: unknown, d: unknown) => [a, b, c1, d], inject: ['S1', 'S2', 'CTX', 'R_HOIST0'] }, { scope: 'request' });
    c.register('F5', { useFactory: (...args: unknown[]) => args, inject: ['S1', 'S2', 'CTX', 'R_HOIST0', 'F3'] }, { scope: 'request' });

    class PlanAToken {}
    c.register(PlanAToken, { useClass: PlanAToken });

    await c.bootstrap();
    const compiled = c.compile();

    const planSsa2 = compiled.compileRoutePlan([RRootSsa2], { contextToken: 'CTX' });
    expect(planSsa2.mode).toBe('tree');
    const ssaInst = planSsa2.getResolver<RRootSsa2>(RRootSsa2)(undefined, 'live-ctx');
    expect(ssaInst.la.h0).toBe(ssaInst.lb.h0);
    expect(ssaInst.la.h1).toBe(ssaInst.lb.h1);
    expect(ssaInst.wc.ctx).toBe('live-ctx');
    expect(ssaInst.x7.e).toBe('s2');

    // Plan A unknown token check
    const planA = compiled.compileRoutePlan([PlanAToken]);
    expect(planA.mode).toBe('none');
    expect(() => planA.getResolver('MISSING_TOK')).toThrow(DependencyResolutionError);

    // getResolver & getRawResolver checks
    expect(() => compiled.getResolver('MISSING_TOK')).toThrow(DependencyResolutionError);
    expect(() => compiled.getRawResolver('MISSING_TOK')).toThrow(DependencyResolutionError);
    expect(compiled.getResolver('F0')()).toBe(0);
    expect(compiled.getRawResolver('F1')()).toBe('s1');
    const reqResolver = compiled.getResolver('F5');
    expect(() => reqResolver()).toThrow(InvalidProviderError);
    const reqScope = compiled.createRequestScope();
    expect((reqResolver(reqScope) as unknown[]).length).toBe(5);

    // 3+ disposers where 1st is async rejecting and later slots also fail, plus 1-disposer clean Symbol.dispose
    class A1 implements OnRequestEnd {
      async onRequestEnd() {
        await Promise.resolve();
        throw new Error('a1 fail');
      }
    }
    class A2 implements Disposable {
      [Symbol.dispose]() {
        throw new Error('a2 sync fail');
      }
    }
    class A3 implements AsyncDisposable {
      async [Symbol.asyncDispose]() {
        await Promise.resolve();
      }
    }
    class UnusedDisposer implements OnRequestEnd {
      onRequestEnd() {}
    }

    const cm = createContainer();
    cm.register(A1, { useClass: A1 }, { scope: 'request' });
    cm.register(A2, { useClass: A2 }, { scope: 'request' });
    cm.register(A3, { useClass: A3 }, { scope: 'request' });
    cm.register(UnusedDisposer, { useClass: UnusedDisposer }, { scope: 'request' });
    const compM = cm.compile();
    const sm = compM.createRequestScope();
    compM.resolveInRequest(A1, sm);
    compM.resolveInRequest(A2, sm);
    compM.resolveInRequest(A3, sm);
    // Intentionally leave UnusedDisposer uninitialized in slot to hit continue branches!
    await expect(compM.disposeRequestScope(sm)).rejects.toThrow(AggregateError);

    // Dynamic factory disposer (1-disposer fallback branch when kind0 === 'dynamic')
    const dynDisposed: boolean[] = [];
    const cd = createContainer();
    cd.register('DYN_DISP', {
      useFactory: () => ({
        async [Symbol.asyncDispose]() {
          await Promise.resolve();
          dynDisposed.push(true);
        },
      }),
    }, { scope: 'request' });
    const compDyn = cd.compile();
    const planDyn = compDyn.compileRoutePlan(['DYN_DISP']);
    const dynSlots = planDyn.createSlots();
    planDyn.getResolver('DYN_DISP')(dynSlots);
    await planDyn.disposeSlots(dynSlots);
    expect(dynDisposed).toEqual([true]);

    // CompiledContainer Symbol.asyncDispose
    await compM[Symbol.asyncDispose]();
    await compM[Symbol.asyncDispose]();
  });

  it('covers 1-disposer onRequestEnd/dispose/asyncDispose, 2-disposer async finish, buildFactoryThunk branches, and bound method caching', async () => {
    const observer = vi.fn();

    // 1-disposer: onRequestEnd (clean sync, clean async, throwing sync + observer, uninitialized slot)
    class SyncReqEnd implements OnRequestEnd {
      disposed = false;
      onRequestEnd() {
        this.disposed = true;
      }
    }
    class AsyncReqEnd implements OnRequestEnd {
      disposed = false;
      async onRequestEnd() {
        await Promise.resolve();
        this.disposed = true;
      }
    }
    class ThrowReqEnd implements OnRequestEnd {
      onRequestEnd() {
        throw new Error('sync throw');
      }
    }
    class AsyncThrowReqEnd implements OnRequestEnd {
      async onRequestEnd() {
        await Promise.resolve();
        throw new Error('async throw');
      }
    }
    class CleanSymDisp implements Disposable {
      disposed = false;
      [Symbol.dispose]() {
        this.disposed = true;
      }
    }
    class CleanAsyncSymDisp implements AsyncDisposable {
      disposed = false;
      async [Symbol.asyncDispose]() {
        await Promise.resolve();
        this.disposed = true;
      }
    }

    for (const [Cls, opts] of [
      [SyncReqEnd, undefined],
      [AsyncReqEnd, undefined],
      [ThrowReqEnd, { onDisposalError: observer }],
      [AsyncThrowReqEnd, { onDisposalError: observer }],
      [CleanSymDisp, undefined],
      [CleanAsyncSymDisp, undefined],
    ] as const) {
      const ci = createContainer();
      ci.register(Cls as never, { useClass: Cls as never }, { scope: 'request' });
      const comp = ci.compile(opts);
      const scEmpty = comp.createRequestScope();
      await comp.disposeRequestScope(scEmpty); // uninitialized slot fast return!
      const scFull = comp.createRequestScope();
      const inst = comp.resolveInRequest(Cls as never, scFull) as { disposed?: boolean };
      await comp.disposeRequestScope(scFull);
      if (inst.disposed !== undefined) expect(inst.disposed).toBe(true);
    }
    expect(observer).toHaveBeenCalledTimes(2);

    // 2-disposer where 1st is sync clean and 2nd is async clean
    const c2clean = createContainer();
    c2clean.register(SyncReqEnd, { useClass: SyncReqEnd }, { scope: 'request' });
    c2clean.register(AsyncReqEnd, { useClass: AsyncReqEnd }, { scope: 'request' });
    const comp2clean = c2clean.compile();
    const s2clean = comp2clean.createRequestScope();
    const i1 = comp2clean.resolveInRequest(SyncReqEnd, s2clean);
    const i2 = comp2clean.resolveInRequest(AsyncReqEnd, s2clean);
    await comp2clean.disposeRequestScope(s2clean);
    expect(i1.disposed && i2.disposed).toBe(true);

    // 3+ disposers where 1st is async AND transient disposables exist (`drainTransientAsync` from `continueDisposeAsync`)
    class TransReqEnd implements OnRequestEnd {
      disposed = false;
      onRequestEnd() {
        this.disposed = true;
      }
    }
    const cMix = createContainer();
    cMix.register(AsyncReqEnd, { useClass: AsyncReqEnd }, { scope: 'request' });
    cMix.register(SyncReqEnd, { useClass: SyncReqEnd }, { scope: 'request' });
    cMix.register(TransReqEnd, { useClass: TransReqEnd }, { scope: 'transient' });
    const compMix = cMix.compile();
    const planMix = compMix.compileRoutePlan([AsyncReqEnd, SyncReqEnd, TransReqEnd]);
    const slotsMix = planMix.createSlots();
    const mA = planMix.getResolver<AsyncReqEnd>(AsyncReqEnd)(slotsMix);
    const mS = planMix.getResolver<SyncReqEnd>(SyncReqEnd)(slotsMix);
    const mT = planMix.getResolver<TransReqEnd>(TransReqEnd)(slotsMix);
    await planMix.disposeSlots(slotsMix);
    expect(mA.disposed && mS.disposed && mT.disposed).toBe(true);

    // Run shutdown without timeout where a fast hook succeeds and another rejects
    class FastShut implements OnShutdown {
      done = false;
      async onShutdown() {
        await Promise.resolve();
        this.done = true;
      }
    }
    class ThrowShut implements OnShutdown {
      onShutdown() {
        throw new Error('no-timeout fail');
      }
    }
    const cNoTo = createContainer();
    cNoTo.register(FastShut, { useClass: FastShut });
    cNoTo.register(ThrowShut, { useClass: ThrowShut });
    const compNoTo = cNoTo.compile();
    const errsNoTo = await compNoTo.shutdown();
    expect(errsNoTo).toHaveLength(1);
    expect(compNoTo.getSingleton(FastShut).done).toBe(true);

    // buildFactoryThunk all arity combinations (0, 1 const/ctx/fn, 2 const+const/fn+const/const+fn/fn+fn, 3 const/fn, 4+)
    const cf = createContainer();
    cf.register('A', { useValue: 'a' });
    cf.register('B', { useValue: 'b' });
    cf.register('CTX', { useValue: 'ctx' }, { scope: 'request' });
    cf.register('REQ', { useFactory: () => ({ r: 1 }) }, { scope: 'request' });
    cf.register('F_C1', { useFactory: (a: unknown) => a, inject: ['A'] }, { scope: 'request' });
    cf.register('F_CTX', { useFactory: (cVal: unknown) => cVal, inject: ['CTX'] }, { scope: 'request' });
    cf.register('F_FN', { useFactory: (r: unknown) => r, inject: ['REQ'] }, { scope: 'request' });
    cf.register('F_CC', { useFactory: (a: unknown, b: unknown) => `${String(a)}${String(b)}`, inject: ['A', 'B'] }, { scope: 'request' });
    cf.register('F_CF', { useFactory: (a: unknown, r: { r: number }) => `${String(a)}${r.r}`, inject: ['A', 'REQ'] }, { scope: 'request' });
    cf.register('F_FC', { useFactory: (r: { r: number }, b: unknown) => `${r.r}${String(b)}`, inject: ['REQ', 'B'] }, { scope: 'request' });
    cf.register('F_FF', { useFactory: (r1: { r: number }, r2: unknown) => ({ r1, r2 }), inject: ['REQ', 'F_FN'] }, { scope: 'request' });
    cf.register('F_3C', { useFactory: (a: unknown, b: unknown, c0: unknown) => [a, b, c0], inject: ['A', 'B', 'A'] }, { scope: 'request' });
    cf.register('F_3F', { useFactory: (a: unknown, b: unknown, r: unknown) => [a, b, r], inject: ['A', 'B', 'REQ'] }, { scope: 'request' });
    cf.register('F_CTR', { useFactory: (ctr: unknown, a: unknown) => [Boolean(ctr), a], inject: [CONTAINER, 'A'] });
    const compF = cf.compile();
    expect(compF.getSingleton('F_CTR')).toEqual([true, 'a']);
    const planF = compF.compileRoutePlan(['F_C1', 'F_CTX', 'F_FN', 'F_CC', 'F_CF', 'F_FC', 'F_FF', 'F_3C', 'F_3F'], { contextToken: 'CTX' });
    const slotsF = planF.createSlots();
    expect(planF.getResolver('F_CC')(slotsF, 'cVal')).toBe('ab');
    expect(planF.getResolver('F_CF')(slotsF, 'cVal')).toBe('a1');
    expect(planF.getResolver('F_FC')(slotsF, 'cVal')).toBe('1b');
    expect(planF.getResolver('F_3C')(slotsF, 'cVal')).toEqual(['a', 'b', 'a']);
    expect(planF.getResolver('F_3F')(slotsF, 'cVal')).toEqual(['a', 'b', { r: 1 }]);
    expect(planF.getResolver('F_CTX')(slotsF, 'cVal')).toBe('cVal');
    await planF.disposeSlots(slotsF);

    // Bound method caching & post-dispose throw on request delay() proxy
    class GreetB {
      static readonly inject = [delay(() => HostA)] as const;
      constructor(public a: HostA) {}
      greet() {
        return `hi-${this.a.id}`;
      }
    }
    class HostA {
      static readonly inject = [delay(() => GreetB)] as const;
      id = 'host';
      constructor(public b: GreetB) {}
    }
    const cdm = createContainer();
    cdm.register(HostA, { useClass: HostA }, { scope: 'request' });
    cdm.register(GreetB, { useClass: GreetB }, { scope: 'request' });
    const compDm = cdm.compile();
    const sDm = compDm.createRequestScope();
    const hInst = compDm.resolveInRequest(HostA, sDm);
    const fn1 = hInst.b.greet;
    const fn2 = hInst.b.greet;
    expect(fn1).toBe(fn2);
    expect(fn1()).toBe('hi-host');
    compDm.disposeRequestScope(sDm);
    expect(() => hInst.b.greet()).toThrow(DIError);

    // Also test Plan B request delay() guard
    class ReentrantA {
      static readonly inject = [delay(() => ReentrantA)] as const;
      tag = 'r';
      constructor(public selfRef: ReentrantA) {}
    }
    const cRe = createContainer();
    cRe.register(ReentrantA, { useClass: ReentrantA }, { scope: 'request' });
    const compRe = cRe.compile();
    const planRe = compRe.compileRoutePlan([ReentrantA]);
    const slotsRe = planRe.createSlots();
    const rInst = planRe.getResolver<ReentrantA>(ReentrantA)(slotsRe);
    expect(rInst.selfRef.tag).toBe('r');
    compRe.disposeRequestScope({ slots: slotsRe, get: () => undefined, set: () => {}, has: () => false, [Symbol.dispose]: () => {}, [Symbol.asyncDispose]: async () => {} });
  });

  it('covers compact-mode (useReg1=false) 2..7+ class & factory thunks, dynamic transient factories, and lifecycle fallback errors', async () => {
    const c = createContainer();
    c.register('S1', { useValue: 'a' });
    c.register('S2', { useValue: 'b' });
    c.register('CTX', { useValue: 'ctx' }, { scope: 'request' });
    class ReqDep {
      val = 1;
    }
    class ReqDisp implements OnRequestEnd {
      disposed = false;
      onRequestEnd() {
        this.disposed = true;
      }
    }
    class TwoCF {
      static readonly inject = ['S1', ReqDep] as const;
      constructor(public a: string, public b: ReqDep) {}
    }
    class TwoFC {
      static readonly inject = [ReqDep, 'S2'] as const;
      constructor(public a: ReqDep, public b: string) {}
    }
    class TwoFF {
      static readonly inject = [ReqDep, ReqDisp] as const;
      constructor(public a: ReqDep, public b: ReqDisp) {}
    }
    class ThreeMix {
      static readonly inject = ['S1', 'S2', ReqDep] as const;
      constructor(public a: string, public b: string, public c1: ReqDep) {}
    }
    class FourMix {
      static readonly inject = ['S1', 'S2', ReqDep, ReqDisp] as const;
      constructor(public a: string, public b: string, public c1: ReqDep, public d: ReqDisp) {}
    }
    class FiveMix {
      static readonly inject = ['S1', 'S2', ReqDep, ReqDisp, 'CTX'] as const;
      constructor(public a: string, public b: string, public c1: ReqDep, public d: ReqDisp, public e: unknown) {}
    }
    class SixMix {
      static readonly inject = ['S1', 'S2', ReqDep, ReqDisp, 'CTX', 'S1'] as const;
      constructor(public a: string, public b: string, public c1: ReqDep, public d: ReqDisp, public e: unknown, public f: string) {}
    }
    class SevenMix {
      static readonly inject = ['S1', 'S2', ReqDep, ReqDisp, 'CTX', 'S1', 'S2'] as const;
      constructor(
        public a: string,
        public b: string,
        public c1: ReqDep,
        public d: ReqDisp,
        public e: unknown,
        public f: string,
        public g: string,
      ) {}
    }
    for (const cls of [ReqDep, ReqDisp, TwoCF, TwoFC, TwoFF, ThreeMix, FourMix, FiveMix, SixMix, SevenMix]) {
      c.register(cls, { useClass: cls }, { scope: 'request' });
    }
    c.register('T_FACT_PLAIN', { useFactory: () => ({ plain: true }) }, { scope: 'transient' });
    c.register(
      'T_FACT_DISP',
      {
        useFactory: (a: unknown) => ({ a, onRequestEnd() {} }),
        inject: ['S1'],
      },
      { scope: 'transient' },
    );
    c.register('S_FACT_1', { useFactory: (a: unknown) => [a], inject: ['S1'] });
    c.register('S_FACT_2', { useFactory: (a: unknown, b: unknown) => [a, b], inject: ['S1', 'S2'] });
    c.register('S_FACT_3', { useFactory: (a: unknown, b: unknown, r: unknown) => [a, b, r], inject: ['S1', 'S2', 'S1'] });

    const comp = c.compile();
    expect(comp.getSingleton('S_FACT_1')).toEqual(['a']);
    expect(comp.getSingleton('S_FACT_2')).toEqual(['a', 'b']);
    expect(comp.getSingleton('S_FACT_3')).toEqual(['a', 'b', 'a']);

    const plan = comp.compileRoutePlan(
      [TwoCF, TwoFC, TwoFF, ThreeMix, FourMix, FiveMix, SixMix, SevenMix, 'T_FACT_PLAIN', 'T_FACT_DISP'],
      { contextToken: 'CTX' },
    );
    expect(plan.mode).toBe('compact');
    const slots = plan.createSlots();
    expect(plan.getResolver<TwoCF>(TwoCF)(slots, 'live').b.val).toBe(1);
    expect(plan.getResolver<TwoFC>(TwoFC)(slots, 'live').b).toBe('b');
    expect(plan.getResolver<TwoFF>(TwoFF)(slots, 'live').b.disposed).toBe(false);
    expect(plan.getResolver<ThreeMix>(ThreeMix)(slots, 'live').c1.val).toBe(1);
    expect(plan.getResolver<FourMix>(FourMix)(slots, 'live').c1.val).toBe(1);
    expect(plan.getResolver<FiveMix>(FiveMix)(slots, 'live').e).toBe('live');
    expect(plan.getResolver<SixMix>(SixMix)(slots, 'live').f).toBe('a');
    expect(plan.getResolver<SevenMix>(SevenMix)(slots, 'live').g).toBe('b');
    expect(plan.getResolver('T_FACT_PLAIN')(slots)).toEqual({ plain: true });
    expect(plan.getResolver('T_FACT_DISP')(slots)).toBeTruthy();
    await plan.disposeSlots(slots);

    // Non-SSA delay proxy resolving to primitive throws InvalidProviderError
    class BadDelayHost {
      static readonly inject = [delay(() => 'PRIM' as never)] as const;
      constructor(public prim: Record<string, unknown>) {}
    }
    const cd = createContainer();
    cd.register('PRIM', { useFactory: () => 123 }, { scope: 'request' });
    cd.register(BadDelayHost, { useClass: BadDelayHost }, { scope: 'request' });
    const compBad = cd.compile();
    const sBad = compBad.createRequestScope();
    const hostBad = compBad.resolveInRequest(BadDelayHost, sBad);
    expect(() => hostBad.prim.foo).toThrow(InvalidProviderError);

    // Dynamic delay proxy property traps & bound cache hit
    class DynB {
      flag = true;
      ping() {
        return 'pong';
      }
    }
    const cdyn = createContainer();
    cdyn.register(DynB, { useClass: DynB });
    cdyn.register('HOST', { useFactory: (b: DynB) => b, inject: [delay(() => DynB)] });
    const pDyn = cdyn.resolve<DynB>('HOST');
    expect(pDyn.ping).toBe(pDyn.ping);
    expect(pDyn.ping()).toBe('pong');
    expect('flag' in pDyn).toBe(true);
    pDyn.flag = false;
    expect(pDyn.flag).toBe(false);
    expect('flag' in pDyn).toBe(true);

    // 1-disposer asyncDispose & dynamic throwing synchronously + SuppressedError fallback
    class SyncThrowAsyncDispose implements AsyncDisposable {
      [Symbol.asyncDispose]() {
        throw new Error('sync throw in asyncDispose');
      }
    }
    const co = createContainer();
    co.register(SyncThrowAsyncDispose, { useClass: SyncThrowAsyncDispose }, { scope: 'request' });
    const compO = co.compile({ onDisposalError: (err) => expect(err.message).toBe('sync throw in asyncDispose') });
    const so1 = compO.createRequestScope();
    compO.resolveInRequest(SyncThrowAsyncDispose, so1);
    compO.disposeRequestScope(so1);

    const dynObs = vi.fn();
    const cdSyncThrow = createContainer();
    cdSyncThrow.register(
      'DYN_SYNC_ERR',
      {
        useFactory: () => ({
          onRequestEnd() {
            throw new Error('dyn sync throw');
          },
        }),
      },
      { scope: 'request' },
    );
    const compDynErr = cdSyncThrow.compile({ onDisposalError: dynObs });
    const planDynErr = compDynErr.compileRoutePlan(['DYN_SYNC_ERR']);
    const sDyn = planDynErr.createSlots();
    await planDynErr.disposeSlots(sDyn); // uninitialized dynamic slot
    const sDyn2 = planDynErr.createSlots();
    planDynErr.getResolver('DYN_SYNC_ERR')(sDyn2);
    await planDynErr.disposeSlots(sDyn2);
    expect(dynObs).toHaveBeenCalledTimes(1);
  });

  it('covers remaining branches in metadata, lifecycle 1/2/SuppressedError fallback, and 2-arg SSA combos', async () => {
    // 1. Metadata optional & Reflect.getMetadata fallback branches
    class PlainClass {}
    expect(getOptionalParams(PlainClass)).toEqual([]);
    class OptNoToken {
      constructor(public missingOpt?: unknown) {}
    }
    Optional()(OptNoToken, undefined, 0);
    const cOpt = createContainer();
    cOpt.register(OptNoToken, { useClass: OptNoToken });
    expect(cOpt.compile().getSingleton(OptNoToken).missingOpt).toBeUndefined();

    // Temporarily expose Reflect.getMetadata without getOwnMetadata to exercise fallback
    const R = Reflect as unknown as {
      getMetadata?: (k: string, t: object) => unknown;
      getOwnMetadata?: (k: string, t: object) => unknown;
    };
    const origGetMeta = R.getMetadata;
    const origGetOwn = R.getOwnMetadata;
    R.getOwnMetadata = undefined;
    R.getMetadata = () => [PlainClass, String, undefined];
    try {
      class ReflTarget {
        constructor(_p: PlainClass, _s: string, _u: unknown) {}
      }
      Optional()(ReflTarget, undefined, 2);
      const cr = createContainer();
      cr.register(PlainClass, { useClass: PlainClass });
      cr.register(ReflTarget, { useClass: ReflTarget });
      // Parameter 1 is String (primitive) without metadata -> throws MissingDependencyMetadataError or resolves failed
      expect(() => cr.compile()).toThrow();
    } finally {
      R.getMetadata = origGetMeta;
      R.getOwnMetadata = origGetOwn;
    }

    // 2. Lifecycle: 1-disposer throw without observer, 2-disposer sync+async and sync+sync without observer, transient throw
    class SThrow implements OnRequestEnd {
      onRequestEnd() {
        throw new Error('st');
      }
    }
    class AThrow implements OnRequestEnd {
      async onRequestEnd() {
        await Promise.resolve();
        throw new Error('at');
      }
    }
    class SClean implements OnRequestEnd {
      onRequestEnd() {}
    }

    const c1 = createContainer();
    c1.register(SThrow, { useClass: SThrow }, { scope: 'request' });
    const comp1 = c1.compile();
    const s1 = comp1.createRequestScope();
    comp1.resolveInRequest(SThrow, s1);
    expect(() => comp1.disposeRequestScope(s1)).toThrow('st');

    // 2-disposer: 1st clean + 2nd async reject (hits line 540)
    const c2a = createContainer();
    c2a.register(SClean, { useClass: SClean }, { scope: 'request' });
    c2a.register(AThrow, { useClass: AThrow }, { scope: 'request' });
    const comp2a = c2a.compile();
    const s2a = comp2a.createRequestScope();
    comp2a.resolveInRequest(SClean, s2a);
    comp2a.resolveInRequest(AThrow, s2a);
    await expect(comp2a.disposeRequestScope(s2a)).rejects.toThrow('at');

    // 2-disposer: 1st sync throw + 2nd sync throw (hits line 552 -> AggregateError)
    const c2b = createContainer();
    c2b.register(SThrow, { useClass: SThrow }, { scope: 'request' });
    c2b.register(SThrow, { useClass: SThrow }, { scope: 'request' });
    class SThrow2 implements OnRequestEnd {
      onRequestEnd() {
        throw new Error('st2');
      }
    }
    const c2bReal = createContainer();
    c2bReal.register(SThrow, { useClass: SThrow }, { scope: 'request' });
    c2bReal.register(SThrow2, { useClass: SThrow2 }, { scope: 'request' });
    const comp2b = c2bReal.compile();
    const s2b = comp2b.createRequestScope();
    comp2b.resolveInRequest(SThrow, s2b);
    comp2b.resolveInRequest(SThrow2, s2b);
    expect(() => comp2b.disposeRequestScope(s2b)).toThrow(AggregateError);

    // 2-disposer: 1st async + 2nd async (hits line 246)
    class AThrow2 implements OnRequestEnd {
      async onRequestEnd() {
        await Promise.resolve();
        throw new Error('at2');
      }
    }
    const c2c = createContainer();
    c2c.register(AThrow, { useClass: AThrow }, { scope: 'request' });
    c2c.register(AThrow2, { useClass: AThrow2 }, { scope: 'request' });
    const comp2c = c2c.compile();
    const s2c = comp2c.createRequestScope();
    comp2c.resolveInRequest(AThrow, s2c);
    comp2c.resolveInRequest(AThrow2, s2c);
    await expect(comp2c.disposeRequestScope(s2c)).rejects.toThrow(AggregateError);

    // Transient sync throw (hits line 304)
    const ct = createContainer();
    ct.register(SThrow, { useClass: SThrow }, { scope: 'transient' });
    const compt = ct.compile();
    const plant = compt.compileRoutePlan([SThrow]);
    const st = plant.createSlots();
    plant.getResolver(SThrow)(st);
    expect(() => plant.disposeSlots(st)).toThrow('st');

    // SuppressedError fallback when globalThis.SuppressedError is absent
    const { combineWithPrimaryError } = await import('../lifecycle.js');
    vi.stubGlobal('SuppressedError', undefined);
    try {
      const merged = combineWithPrimaryError(new Error('primary'), new Error('disp')) as Error & {
        suppressed?: Error;
      };
      expect(merged.message).toBe('primary');
      expect(merged.suppressed?.message).toBe('disp');
    } finally {
      vi.unstubAllGlobals();
    }

    // 3. Plan B-SSA-2 fallback 2-arg bindings (`const+reg1`, `ctx+reg0`, `const+const` under SSA)
    const cs = createContainer();
    cs.register('S1', { useValue: 'v1' });
    cs.register('CTX', { useValue: 'ctx' }, { scope: 'request' });
    class H0 {
      h = 0;
    }
    class H1 {
      static readonly inject = [H0] as const;
      constructor(public h0: H0) {}
    }
    class MixCtxReg0 {
      static readonly inject = ['CTX', H0] as const;
      constructor(public ctx: unknown, public h0: H0) {}
    }
    class MixReg0Ctx {
      static readonly inject = [H0, 'CTX'] as const;
      constructor(public h0: H0, public ctx: unknown) {}
    }
    class MixConstReg1 {
      static readonly inject = ['S1', H1] as const;
      constructor(public s: string, public h1: H1) {}
    }
    class MixConstConst {
      static readonly inject = ['S1', 'S1'] as const;
      constructor(public s1: string, public s2: string) {}
    }
    class MixRoot {
      static readonly inject = [H0, H1, MixCtxReg0, MixReg0Ctx, MixConstReg1, MixConstConst] as const;
      constructor(
        public a: H0,
        public b: H1,
        public c1: MixCtxReg0,
        public d: MixReg0Ctx,
        public e: MixConstReg1,
        public f: MixConstConst,
      ) {}
    }
    for (const cls of [H0, H1, MixCtxReg0, MixReg0Ctx, MixConstReg1, MixConstConst, MixRoot]) {
      cs.register(cls, { useClass: cls }, { scope: 'request' });
    }
    const compS = cs.compile();
    const planS = compS.compileRoutePlan([MixRoot], { contextToken: 'CTX' });
    expect(planS.mode).toBe('tree');
    const sOut = planS.getResolver<MixRoot>(MixRoot)(undefined, 'live');
    expect(sOut.c1.ctx).toBe('live');
    expect(sOut.e.h1.h0).toBe(sOut.a);
    expect(sOut.f.s1).toBe('v1');

    // 4. Child container multi-records, inherited singletons, transient dynamic resolve, and CONTAINER dynamic inject
    const cp = createContainer();
    class ParentSvc {
      id = 42;
    }
    cp.register(ParentSvc, { useClass: ParentSvc });
    cp.register('MULTI', { useValue: 'p1' }, { multi: true });
    cp.register('TRANS_DYN', { useFactory: (cVal: unknown) => ({ cVal }), inject: [CONTAINER] }, { scope: 'transient' });
    const cc = cp.createChild();
    cc.register('MULTI', { useValue: 'c1' }, { multi: true });
    expect(cc.resolveAll('MULTI')).toEqual(['p1', 'c1']);
    expect(cc.resolve(ParentSvc)).toBe(cp.resolve(ParentSvc));
    expect(() => cc.resolve('NO_SUCH_TOKEN')).toThrow(DependencyResolutionError);
    const dynTrans = cc.resolve<{ cVal: unknown }>('TRANS_DYN');
    expect(dynTrans.cVal).toBe(cc);
    cc.clearInstances();
    expect(cc.compile().getSingleton(ParentSvc)).toBe(cp.resolve(ParentSvc));
    class SvcStage3 {}
    Service()(SvcStage3, { kind: 'class', name: 'SvcStage3' });
    class RepoStage3 {}
    Repository()(RepoStage3, { kind: 'class', name: 'RepoStage3' });
    expect(getServiceType(SvcStage3)).toBe('service');
    expect(getServiceType(RepoStage3)).toBe('repository');
  });

  it('covers Plan C mixed disposable + non-disposable sync/async/throwing disposal without WeakSet', async () => {
    const c = createContainer();
    let disposedCount = 0;

    @Service({ scope: 'request' })
    class SharedNonDisp {
      id = 1;
    }

    @Service({ scope: 'request' })
    class SyncDisp {
      onRequestEnd() {
        disposedCount++;
      }
    }

    @Service({ scope: 'request' })
    class AsyncDisp {
      async onRequestEnd() {
        disposedCount++;
      }
    }

    @Service({ scope: 'request' })
    class ThrowDisp {
      onRequestEnd() {
        throw new Error('compact boom');
      }
    }

    class MixedSyncCtrl {
      static readonly inject = [SharedNonDisp, SharedNonDisp, SyncDisp] as const;
      constructor(
        readonly a: SharedNonDisp,
        readonly b: SharedNonDisp,
        readonly d: SyncDisp,
      ) {}
    }

    class MixedAsyncCtrl {
      static readonly inject = [SharedNonDisp, SharedNonDisp, AsyncDisp] as const;
      constructor(
        readonly a: SharedNonDisp,
        readonly b: SharedNonDisp,
        readonly d: AsyncDisp,
      ) {}
    }

    class MixedThrowCtrl {
      static readonly inject = [SharedNonDisp, SharedNonDisp, ThrowDisp] as const;
      constructor(
        readonly a: SharedNonDisp,
        readonly b: SharedNonDisp,
        readonly d: ThrowDisp,
      ) {}
    }

    for (const cls of [SharedNonDisp, SyncDisp, AsyncDisp, ThrowDisp, MixedSyncCtrl, MixedAsyncCtrl, MixedThrowCtrl]) {
      c.register(cls, { useClass: cls });
    }

    const compiled = c.compile();

    const pSync = compiled.compileRoutePlan([MixedSyncCtrl]);
    const s1 = pSync.createSlots();
    pSync.getResolver(MixedSyncCtrl)(s1);
    expect(pSync.disposeSlots(s1)).toBeUndefined();

    const pAsync = compiled.compileRoutePlan([MixedAsyncCtrl]);
    const s2 = pAsync.createSlots();
    pAsync.getResolver(MixedAsyncCtrl)(s2);
    await pAsync.disposeSlots(s2);

    const pThrow = compiled.compileRoutePlan([MixedThrowCtrl]);
    const s3 = pThrow.createSlots();
    pThrow.getResolver(MixedThrowCtrl)(s3);
    expect(() => pThrow.disposeSlots(s3)).toThrow('compact boom');

    expect(disposedCount).toBe(2);

    // Delayed request cycle with async & throwing disposer -> hits DISPOSED_SLOT_ARRAYS branches
    const c2 = createContainer();
    @Service({ scope: 'request' })
    class CycA {
      static readonly inject = [delay(() => CycB)] as const;
      constructor(readonly b: unknown) {}
      async onRequestEnd() {
        disposedCount++;
      }
    }
    @Service({ scope: 'request' })
    class CycB {
      static readonly inject = [CycA] as const;
      constructor(readonly a: CycA) {}
    }
    @Service({ scope: 'request' })
    class CycThrowA {
      static readonly inject = [delay(() => CycThrowB)] as const;
      constructor(readonly b: unknown) {}
      onRequestEnd() {
        throw new Error('cyc boom');
      }
    }
    @Service({ scope: 'request' })
    class CycThrowB {
      static readonly inject = [CycThrowA] as const;
      constructor(readonly a: CycThrowA) {}
    }
    for (const cls of [CycA, CycB, CycThrowA, CycThrowB]) {
      c2.register(cls, { useClass: cls });
    }
    const comp2 = c2.compile();
    const pCyc = comp2.compileRoutePlan([CycA]);
    const cs1 = pCyc.createSlots();
    pCyc.getResolver(CycA)(cs1);
    await pCyc.disposeSlots(cs1);
    expect(pCyc.disposeSlots(cs1)).toBeUndefined();

    const pCycT = comp2.compileRoutePlan([CycThrowA]);
    const cs2 = pCycT.createSlots();
    pCycT.getResolver(CycThrowA)(cs2);
    expect(() => pCycT.disposeSlots(cs2)).toThrow('cyc boom');
  });

  it('covers 3-arg and 4-arg bitmask class thunk specializations (masks 1,2,4,7,8,15)', () => {
    const c = createContainer();
    c.register('S', { useValue: 10 });
    @Service({ scope: 'request' })
    class R {
      v = 1;
    }
    class C3_1 { static readonly inject = [R, 'S', 'S'] as const; constructor(readonly a: R, readonly b: number, readonly c: number) {} }
    class C3_2 { static readonly inject = ['S', R, 'S'] as const; constructor(readonly a: number, readonly b: R, readonly c: number) {} }
    class C3_4 { static readonly inject = ['S', 'S', R] as const; constructor(readonly a: number, readonly b: number, readonly c: R) {} }
    class C3_7 { static readonly inject = [R, R, R] as const; constructor(readonly a: R, readonly b: R, readonly c: R) {} }
    class C4_1 { static readonly inject = [R, 'S', 'S', 'S'] as const; constructor(readonly a: R, readonly b: number, readonly c: number, readonly d: number) {} }
    class C4_2 { static readonly inject = ['S', R, 'S', 'S'] as const; constructor(readonly a: number, readonly b: R, readonly c: number, readonly d: number) {} }
    class C4_4 { static readonly inject = ['S', 'S', R, 'S'] as const; constructor(readonly a: number, readonly b: number, readonly c: R, readonly d: number) {} }
    class C4_8 { static readonly inject = ['S', 'S', 'S', R] as const; constructor(readonly a: number, readonly b: number, readonly c: number, readonly d: R) {} }
    class C4_15 { static readonly inject = [R, R, R, R] as const; constructor(readonly a: R, readonly b: R, readonly c: R, readonly d: R) {} }
    for (const cls of [R, C3_1, C3_2, C3_4, C3_7, C4_1, C4_2, C4_4, C4_8, C4_15]) {
      c.register(cls, { useClass: cls });
    }
    const comp = c.compile();
    const scope = comp.createRequestScope();
    for (const cls of [C3_1, C3_2, C3_4, C3_7, C4_1, C4_2, C4_4, C4_8, C4_15]) {
      expect(comp.resolveInRequest(cls, scope)).toBeInstanceOf(cls);
    }
    comp.disposeRequestScope(scope);
  });
});
