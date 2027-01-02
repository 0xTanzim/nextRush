import {
  CONTAINER,
  ROUTE_CONTEXT,
  SetMetadata,
  createParamDecorator,
  createToken,
  type CanActivate,
  type CompiledContainer,
  type Container,
  type DynamicModule,
  type GuardContext,
  type GuardFn,
  type OnInit,
  type Token,
} from '@nextrush/class';
import { isThenable } from '@nextrush/http-codec/thenable';
import type { InferInput, InferOutput, StandardSchemaV1 } from '@nextrush/schema';
import {
  CLASS_CONTAINER_KEY,
  GUARD_DENY_STATUS_KEY,
  MIDDLEWARE_NAME_KEY,
  StageEffects,
  StageKind,
  TENANCY_ROUTE_MODE_KEY,
  TENANCY_STAGE_KEY,
  tagStage,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { Context, Middleware, Next, SymbolToken, Tenant } from '@nextrush/types';
import { defineTenancy } from './builder.js';
import {
  getTenant,
  markMounted,
  requireTenant,
  sealTenantDiRead,
} from './context.js';
import { configError } from './errors.js';
import { isId, isRecord, isSource } from './isolation.js';
import { ownerOfTenancy, tagTenancyStage } from './pipeline.js';
import { createTenantClsStore, tenantClsMiddleware, type TenantClsStore } from './cls.js';
import type {
  ExactSkipRule,
  MaybePromise,
  NamedSelector,
  NarrowOptions,
  StateCarrier,
  Tenancy,
  TenancyMiddlewareOptions,
  TenantAdmission,
  TenantCacheConfig,
  TenantCacheStoreOptions,
  TenantEvent,
  TenantLookupInput,
  TenantLookupResult,
  TenantRequest,
  TenantScopeLookupInput,
  TenantScopeResult,
  TenantStore,
} from './types.js';

export type TenantClassGuard = GuardFn & CanActivate;

export interface CurrentTenantOptions {
  readonly required?: boolean;
}

export function createTenantGuard<TData, K extends string = string>(
  tenancy: Tenancy<TData, K>,
  options?: TenancyMiddlewareOptions
): TenantClassGuard {
  const owner = ownerOfTenancy(tenancy);
  const mw = tenancy.middleware(options);
  const guard: GuardFn = (ctx: GuardContext): boolean | Promise<boolean> => {
    let allowed = false;
    const next = ((): void => {
      allowed = true;
    }) as unknown as Next;
    const result = mw(ctx as unknown as Context, next);
    return isThenable(result) ? Promise.resolve(result).then(() => allowed) : allowed;
  };
  tagTenancyStage(guard, owner);
  Object.defineProperty(guard, 'canActivate', { value: guard, configurable: true });
  return guard as TenantClassGuard;
}

export const CurrentTenant = createParamDecorator<CurrentTenantOptions | undefined>((options, ctx) =>
  options?.required === false ? getTenant(ctx) : requireTenant(ctx)
);

type ExtractTokenValue<T> =
  T extends SymbolToken<infer V>
    ? V
    : T extends new (...args: never[]) => infer Instance
      ? Instance
      : T extends Token<infer V>
        ? V
        : unknown;

type MapTokens<T extends readonly unknown[]> = {
  readonly [I in keyof T]: ExtractTokenValue<T[I]>;
};

interface NarrowMetaSpec {
  readonly paramOrSelector: string | ((req: TenantRequest) => string | undefined);
  readonly options: NarrowOptions | undefined;
}

export interface ClassTenancyHandle<
  TData = Record<string, unknown>,
  TKind extends string = string,
> extends Tenancy<TData, TKind> {
  readonly TENANCY: Token<Tenancy<TData, TKind>>;
  readonly TENANT: Token<Tenant<TData, TKind>>;
  readonly CURRENT: TenantClsStore<TData, TKind>;
  readonly Guard: new (tenancy: Tenancy<TData, TKind>) => CanActivate;
  module(options?: { readonly imports?: DynamicModule['imports'] }): DynamicModule;
  clsMiddleware(): Middleware;
  Narrow(
    kind: TKind,
    paramOrSelector: string | ((req: TenantRequest) => string | undefined),
    options?: NarrowOptions
  ): ClassDecorator & MethodDecorator;
  CurrentTenant(options?: CurrentTenantOptions): ParameterDecorator;
  Skip(): ClassDecorator & MethodDecorator;
  Optional(): ClassDecorator & MethodDecorator;
}

interface ClassBuilderState {
  readonly name: string;
  readonly selectors: readonly NamedSelector[];
  readonly scopes: readonly string[];
  readonly schema: StandardSchemaV1 | undefined;
  readonly regions: readonly string[] | undefined;
  readonly cells: readonly string[] | undefined;
  readonly injectTokens: readonly unknown[];
  readonly resolveFactory: ((...deps: readonly unknown[]) => (input: TenantLookupInput) => unknown) | undefined;
  readonly resolveScopeFactory: ((...deps: readonly unknown[]) => (input: TenantScopeLookupInput<unknown>) => unknown) | undefined;
  readonly admitFactory: ((...deps: readonly unknown[]) => (tenant: Tenant<unknown>, req: TenantRequest) => unknown) | undefined;
  readonly cacheConfig: TenantCacheConfig | undefined;
  readonly cacheStore: TenantStore | undefined;
  readonly cacheStoreOpts: TenantCacheStoreOptions | undefined;
  readonly limits: { readonly timeoutMs?: number; readonly maxInFlight?: number; readonly coalesce?: boolean } | undefined;
  readonly denyMode: '403' | '404';
  readonly skipRules: readonly ExactSkipRule[];
  readonly onEvent: ((event: TenantEvent, ctx?: StateCarrier) => void) | undefined;
}

export interface ClassTenancyBuilder<
  TSource extends string = never,
  TKind extends string = string,
  TDeps extends readonly unknown[] = readonly [],
  TInput = unknown,
  TOutput = Record<string, unknown>,
  THasSchema extends boolean = false,
> {
  from<const S extends readonly NamedSelector[]>(
    ...selectors: S
  ): ClassTenancyBuilder<
    TSource | (S[number] extends NamedSelector<infer N> ? N : never),
    TKind,
    TDeps,
    TInput,
    TOutput,
    THasSchema
  >;
  scopes<const K extends readonly string[]>(
    ...kinds: K
  ): ClassTenancyBuilder<TSource, K[number], TDeps, TInput, TOutput, THasSchema>;
  schema<S extends StandardSchemaV1>(
    validator: S
  ): ClassTenancyBuilder<TSource, TKind, TDeps, InferInput<S>, InferOutput<S>, true>;
  regions(...allowedRegions: readonly string[]): ClassTenancyBuilder<TSource, TKind, TDeps, TInput, TOutput, THasSchema>;
  cells(...allowedCells: readonly string[]): ClassTenancyBuilder<TSource, TKind, TDeps, TInput, TOutput, THasSchema>;
  inject<const Tokens extends readonly unknown[]>(
    ...tokens: Tokens
  ): ClassTenancyBuilder<TSource, TKind, Tokens, TInput, TOutput, THasSchema>;
  resolve<TInferred = TInput>(
    factory: (
      ...deps: MapTokens<TDeps>
    ) => (
      input: TenantLookupInput<TSource, TKind>
    ) => MaybePromise<TenantLookupResult<THasSchema extends true ? TInput : TInferred, TKind>>
  ): THasSchema extends true
    ? ClassTenancyBuilder<TSource, TKind, TDeps, TInput, TOutput, true>
    : ClassTenancyBuilder<TSource, TKind, TDeps, TInferred, TInferred>;
  resolveScope(
    factory: (
      ...deps: MapTokens<TDeps>
    ) => (input: TenantScopeLookupInput<TOutput, TKind>) => MaybePromise<TenantScopeResult<TKind>>
  ): ClassTenancyBuilder<TSource, TKind, TDeps, TInput, TOutput, THasSchema>;
  admit(
    factory: (
      ...deps: MapTokens<TDeps>
    ) => (tenant: Tenant<TOutput, TKind>, req: TenantRequest) => MaybePromise<TenantAdmission>
  ): ClassTenancyBuilder<TSource, TKind, TDeps, TInput, TOutput, THasSchema>;
  cache(config: TenantCacheConfig): ClassTenancyBuilder<TSource, TKind, TDeps, TInput, TOutput, THasSchema>;
  cacheStore(
    store: TenantStore,
    options?: TenantCacheStoreOptions
  ): ClassTenancyBuilder<TSource, TKind, TDeps, TInput, TOutput, THasSchema>;
  limits(config: {
    readonly timeoutMs?: number;
    readonly maxInFlight?: number;
    readonly coalesce?: boolean;
  }): ClassTenancyBuilder<TSource, TKind, TDeps, TInput, TOutput, THasSchema>;
  denyMode(mode: '403' | '404'): ClassTenancyBuilder<TSource, TKind, TDeps, TInput, TOutput, THasSchema>;
  skip(...rules: readonly ExactSkipRule[]): ClassTenancyBuilder<TSource, TKind, TDeps, TInput, TOutput, THasSchema>;
  onEvent(
    fn: (event: TenantEvent, ctx?: StateCarrier) => void
  ): ClassTenancyBuilder<TSource, TKind, TDeps, TInput, TOutput, THasSchema>;
  build(): ClassTenancyHandle<TOutput, TKind>;
}

function buildHandle(state: ClassBuilderState): ClassTenancyHandle {
  if (state.resolveFactory === undefined) {
    throw configError(
      'defineClassTenancy() requires resolve().',
      'Call .resolve((...deps) => ({ source, value, signal }) => okTenant(id, data)) before .build().'
    );
  }
  const resolveFactory = state.resolveFactory;
  const name = state.name;
  const TENANCY = createToken<Tenancy>(`nextrush:tenancy:${name}`);
  const TENANT = createToken<Tenant>(`nextrush:tenancy:${name}:tenant`);
  const skipSym = Symbol(`nextrush:tenancy:${name}:skip`);
  const optionalSym = Symbol(`nextrush:tenancy:${name}:optional`);
  const narrowSymbols = new Map<string, symbol>();
  const declaredOrder: string[] = [...state.scopes];

  let clsStore: TenantClsStore | undefined;
  const getClsStore = (): TenantClsStore => {
    clsStore ??= createTenantClsStore();
    return clsStore;
  };

  let activeTenancy: Tenancy | undefined;
  let instantiatedAsSingleton = false;
  const buildWithDeps = (deps: readonly unknown[]): Tenancy => {
    let builder = defineTenancy(name).from(...state.selectors);
    if (state.scopes.length > 0) builder = builder.scopes(...state.scopes);
    if (state.schema !== undefined) builder = builder.schema(state.schema);
    if (state.regions !== undefined) builder = builder.regions(...state.regions);
    if (state.cells !== undefined) builder = builder.cells(...state.cells);
    builder = builder.resolve(resolveFactory(...deps) as never);
    if (state.resolveScopeFactory !== undefined) {
      builder = builder.resolveScope(state.resolveScopeFactory(...deps) as never);
    }
    if (state.admitFactory !== undefined) {
      builder = builder.admit(state.admitFactory(...deps) as never);
    }
    if (state.cacheConfig !== undefined) builder = builder.cache(state.cacheConfig);
    if (state.cacheStore !== undefined) builder = builder.cacheStore(state.cacheStore, state.cacheStoreOpts);
    if (state.limits !== undefined) builder = builder.limits(state.limits);
    builder = builder.denyMode(state.denyMode);
    if (state.skipRules.length > 0) builder = builder.skip(...state.skipRules);
    if (state.onEvent !== undefined) builder = builder.onEvent(state.onEvent);
    return builder.build();
  };

  const ensureTenancy = (): Tenancy => {
    if (activeTenancy !== undefined) return activeTenancy;
    if (state.injectTokens.length > 0) {
      throw configError(
        `Tenancy "${name}" uses .inject(...) and must be resolved through ${name}.module() / ${name}.Guard.`,
        'Register handle.module() inside @Module({ imports: [...] }).'
      );
    }
    activeTenancy = buildWithDeps([]);
    return activeTenancy;
  };

  const getNarrowSymbol = (kind: string): symbol => {
    let sym = narrowSymbols.get(kind);
    if (sym === undefined) {
      sym = Symbol(`nextrush:tenancy:${name}:narrow:${kind}`);
      narrowSymbols.set(kind, sym);
      if (!declaredOrder.includes(kind)) declaredOrder.push(kind);
    }
    return sym;
  };

  class TenancyGuard implements CanActivate {
    static readonly inject = [TENANCY] as const;
    private readonly tenancy: Tenancy;
    private readonly requiredMw: Middleware;
    private readonly optionalMw: Middleware;
    private readonly narrowCache = new Map<string, Middleware>();

    constructor(tenancy: Tenancy) {
      this.tenancy = tenancy;
      this.requiredMw = tenancy.middleware({ optional: false });
      this.optionalMw = tenancy.middleware({ optional: true });
    }

    canActivate(ctx: GuardContext): boolean | Promise<boolean> {
      const routeMode = ctx.getMetadata(TENANCY_ROUTE_MODE_KEY);
      if (ctx.getMetadata(skipSym) === true || routeMode === 'skip') {
        markMounted(ctx, ownerOfTenancy(this.tenancy));
        return true;
      }
      const optional = ctx.getMetadata(optionalSym) === true || routeMode === 'optional';
      const baseMw = optional ? this.optionalMw : this.requiredMw;

      let narrowChain: Middleware[] | undefined;
      for (const kind of declaredOrder) {
        const sym = narrowSymbols.get(kind);
        if (sym === undefined) continue;
        const spec = ctx.getMetadata(sym) as NarrowMetaSpec | undefined;
        if (spec !== undefined) {
          let narrowMw: Middleware | undefined;
          if (typeof spec.paramOrSelector === 'string' && spec.options === undefined) {
            const cacheKey = `${kind}:${spec.paramOrSelector}`;
            narrowMw = this.narrowCache.get(cacheKey);
            if (narrowMw === undefined) {
              narrowMw = this.tenancy.narrow(kind, spec.paramOrSelector);
              this.narrowCache.set(cacheKey, narrowMw);
            }
          } else {
            narrowMw = this.tenancy.narrow(kind, spec.paramOrSelector, spec.options);
          }
          narrowChain ??= [];
          narrowChain.push(narrowMw);
        }
      }

      const runNarrow = (idx: number): boolean | Promise<boolean> => {
        if (narrowChain === undefined || idx >= narrowChain.length) return true;
        const mw = narrowChain[idx];
        if (mw === undefined) return true;
        let nextResult: boolean | Promise<boolean> = false;
        const next = ((): void | Promise<void> => {
          nextResult = runNarrow(idx + 1);
          return isThenable(nextResult) ? Promise.resolve(nextResult).then(() => undefined) : undefined;
        }) as unknown as Next;
        const out = mw(ctx as unknown as Context, next);
        if (isThenable(out)) {
          return Promise.resolve(out).then(() => nextResult);
        }
        return nextResult;
      };

      let baseNextResult: boolean | Promise<boolean> = false;
      const baseNext = ((): void | Promise<void> => {
        if (narrowChain !== undefined && (!optional || this.tenancy.get(ctx) !== undefined)) {
          baseNextResult = runNarrow(0);
        } else {
          baseNextResult = true;
        }
        return isThenable(baseNextResult)
          ? Promise.resolve(baseNextResult).then(() => undefined)
          : undefined;
      }) as unknown as Next;
      const out = baseMw(ctx as unknown as Context, baseNext);
      if (isThenable(out)) {
        return Promise.resolve(out).then(() => baseNextResult);
      }
      return baseNextResult;
    }
  }
  tagStage(TenancyGuard as unknown as Middleware, StageKind.GUARD);
  tagStageEffects(TenancyGuard as unknown as Middleware, StageEffects.PARSES_IDENTITY);
  Object.defineProperties(TenancyGuard, {
    name: { value: name, configurable: true },
    [MIDDLEWARE_NAME_KEY]: { value: name, configurable: true },
    [GUARD_DENY_STATUS_KEY]: { value: state.denyMode === '404' ? 404 : 403, configurable: true },
    [TENANCY_STAGE_KEY]: { value: true, configurable: true },
  });

  class TenancyScopeValidator implements OnInit {
    static readonly inject = [CONTAINER] as const;
    private readonly container: Container;
    constructor(container: Container) {
      this.container = container;
    }

    onInit(): void {
      const compiled = (
        this.container as unknown as Partial<Record<symbol, CompiledContainer>>
      )[CLASS_CONTAINER_KEY];
      if (compiled !== undefined) {
        if (compiled.has(TENANCY) && compiled.effectiveScopeOf(TENANCY) !== 'singleton') {
          throw configError(
            `defineClassTenancy("${name}") resolver dependencies must be singleton-scoped.`,
            'Remove request-scoped dependencies (such as ROUTE_CONTEXT) from .inject(...).'
          );
        }
        return;
      }
      if (!instantiatedAsSingleton) {
        throw configError(
          `defineClassTenancy("${name}") resolver dependencies must be singleton-scoped.`,
          'Remove request-scoped dependencies (such as ROUTE_CONTEXT) from .inject(...).'
        );
      }
    }
  }

  class TenancyDynamicModule {
    readonly tenancyName = name;
  }
  Object.defineProperty(TenancyDynamicModule, 'name', {
    value: `TenancyModule(${name})`,
    configurable: true,
  });

  const CURRENT: TenantClsStore = Object.freeze({
    run: <R,>(tenant: Tenant, fn: () => R): R => getClsStore().run(tenant, fn),
    get: (): Tenant | undefined => getClsStore().get(),
    require: (): Tenant => getClsStore().require(),
  });

  const handle: ClassTenancyHandle = {
    TENANCY,
    TENANT,
    CURRENT,
    Guard: TenancyGuard,
    module(options): DynamicModule {
      instantiatedAsSingleton = false;
      return {
        module: TenancyDynamicModule,
        global: true,
        ...(options?.imports === undefined ? {} : { imports: options.imports }),
        providers: [
          {
            provide: TENANCY,
            scope: 'singleton',
            inject: [...state.injectTokens] as Token[],
            useFactory: (...deps: readonly unknown[]) => {
              instantiatedAsSingleton = true;
              const built = buildWithDeps(deps);
              activeTenancy = built;
              return built;
            },
          },
          {
            provide: TENANT,
            scope: 'request',
            inject: [TENANCY, ROUTE_CONTEXT],
            useFactory: (tenancy: Tenancy, ctx: StateCarrier) => {
              sealTenantDiRead(ctx);
              return tenancy.require(ctx);
            },
          },
          TenancyGuard,
          TenancyScopeValidator,
        ],
        exports: [TENANCY, TENANT, TenancyGuard],
      };
    },
    clsMiddleware: () => tenantClsMiddleware(getClsStore()),
    Narrow(kind, paramOrSelector, options) {
      if (!isId(kind)) throw configError('Narrow() kind must be a valid identifier.');
      const sym = getNarrowSymbol(kind);
      const spec: NarrowMetaSpec = { paramOrSelector, options };
      return SetMetadata(sym, spec);
    },
    CurrentTenant: (options) => CurrentTenant(options),
    Skip: () => {
      const a = SetMetadata(skipSym, true);
      const b = SetMetadata(TENANCY_ROUTE_MODE_KEY, 'skip');
      return (target: object, key?: string | symbol, desc?: PropertyDescriptor) => {
        (a as (...args: unknown[]) => unknown)(target, key, desc);
        (b as (...args: unknown[]) => unknown)(target, key, desc);
      };
    },
    Optional: () => {
      const a = SetMetadata(optionalSym, true);
      const b = SetMetadata(TENANCY_ROUTE_MODE_KEY, 'optional');
      return (target: object, key?: string | symbol, desc?: PropertyDescriptor) => {
        (a as (...args: unknown[]) => unknown)(target, key, desc);
        (b as (...args: unknown[]) => unknown)(target, key, desc);
      };
    },
    middleware: (opts) => ensureTenancy().middleware(opts),
    narrow: (kind, paramOrSelector, opts) => ensureTenancy().narrow(kind, paramOrSelector, opts),
    resolve: (ref, signal) => ensureTenancy().resolve(ref, signal),
    load: (tenantId, opts) => ensureTenancy().load(tenantId, opts),
    get: (ctx) => ensureTenancy().get(ctx),
    require: (ctx) => ensureTenancy().require(ctx),
    invalidate: (tenantId) => ensureTenancy().invalidate(tenantId),
    invalidateLocal: (tenantId) => {
      ensureTenancy().invalidateLocal(tenantId);
    },
    invalidateLookup: (ref) => ensureTenancy().invalidateLookup(ref),
    invalidateLookupLocal: (ref) => {
      ensureTenancy().invalidateLookupLocal(ref);
    },
    describe: () => ensureTenancy().describe(),
  };

  return Object.freeze(handle);
}

function makeClassBuilder(state: ClassBuilderState): ClassTenancyBuilder {
  const next = (patch: Partial<ClassBuilderState>): ClassTenancyBuilder =>
    makeClassBuilder({ ...state, ...patch });

  return Object.freeze({
    from: (...selectors: readonly NamedSelector[]) =>
      next({ selectors: [...state.selectors, ...selectors] }),
    scopes: (...kinds: readonly string[]) => {
      for (const kind of kinds) {
        if (!isId(kind)) throw configError(`Invalid scope kind "${String(kind)}".`);
      }
      return next({ scopes: [...kinds] });
    },
    schema: (validator: StandardSchemaV1) => next({ schema: validator }),
    regions: (...allowedRegions: readonly string[]) => {
      for (const region of allowedRegions) {
        if (!isId(region)) throw configError(`Invalid region "${String(region)}".`);
      }
      return next({ regions: [...allowedRegions] });
    },
    cells: (...allowedCells: readonly string[]) => {
      for (const cell of allowedCells) {
        if (!isId(cell)) throw configError(`Invalid cell "${String(cell)}".`);
      }
      return next({ cells: [...allowedCells] });
    },
    inject: (...tokens: readonly unknown[]) => next({ injectTokens: [...tokens] }),
    resolve: (factory: (...deps: readonly unknown[]) => (input: TenantLookupInput) => unknown) => {
      if (typeof factory !== 'function') throw configError('resolve() requires a factory function.');
      return next({ resolveFactory: factory });
    },
    resolveScope: (
      factory: (...deps: readonly unknown[]) => (input: TenantScopeLookupInput<unknown>) => unknown
    ) => {
      if (typeof factory !== 'function') throw configError('resolveScope() requires a factory function.');
      return next({ resolveScopeFactory: factory });
    },
    admit: (
      factory: (...deps: readonly unknown[]) => (tenant: Tenant<unknown>, req: TenantRequest) => unknown
    ) => {
      if (typeof factory !== 'function') throw configError('admit() requires a factory function.');
      return next({ admitFactory: factory });
    },
    cache: (config: TenantCacheConfig) => {
      if (!isRecord(config)) throw configError('cache() requires a config object.');
      return next({ cacheConfig: config });
    },
    cacheStore: (store: TenantStore, options?: TenantCacheStoreOptions) => {
      if (!isRecord(store)) throw configError('cacheStore() requires a TenantStore.');
      return next({ cacheStore: store, cacheStoreOpts: options });
    },
    limits: (config: { readonly timeoutMs?: number; readonly maxInFlight?: number; readonly coalesce?: boolean }) => {
      if (!isRecord(config)) throw configError('limits() requires a config object.');
      return next({ limits: config });
    },
    denyMode: (mode: '403' | '404') => {
      const value: string = mode;
      if (value !== '403' && value !== '404') {
        throw configError('denyMode() must be "403" or "404".');
      }
      return next({ denyMode: mode });
    },
    skip: (...rules: readonly ExactSkipRule[]) => next({ skipRules: [...state.skipRules, ...rules] }),
    onEvent: (fn: (event: TenantEvent, ctx?: StateCarrier) => void) => {
      if (typeof fn !== 'function') throw configError('onEvent() requires a function.');
      return next({ onEvent: fn });
    },
    build: () => buildHandle(state),
  }) as unknown as ClassTenancyBuilder;
}

export function defineClassTenancy(name = 'tenancy'): ClassTenancyBuilder {
  if (!isSource(name)) {
    throw configError('defineClassTenancy() name must be a valid non-empty identifier.');
  }
  return makeClassBuilder({
    name,
    selectors: [],
    scopes: [],
    schema: undefined,
    regions: undefined,
    cells: undefined,
    injectTokens: [],
    resolveFactory: undefined,
    resolveScopeFactory: undefined,
    admitFactory: undefined,
    cacheConfig: undefined,
    cacheStore: undefined,
    cacheStoreOpts: undefined,
    limits: undefined,
    denyMode: '403',
    skipRules: [],
    onEvent: undefined,
  });
}
