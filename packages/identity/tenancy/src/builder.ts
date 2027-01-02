import {
  readStandardSchema,
  runStandardSchemaSnapshot,
  type InferInput,
  type InferOutput,
  type StandardSchemaSnapshot,
  type StandardSchemaV1,
} from '@nextrush/schema';
import type { Tenant } from '@nextrush/types';
import { createL2Coordinator, createMemoryCache } from './cache.js';
import type { TenantOwner } from './context.js';
import { TENANT_ERROR_CODES, configError, invalidRecordError } from './errors.js';
import { getSelectorKind, isId, isRecord, isSource, readCount, readFlag, readList } from './isolation.js';
import { compileSkip, createTenancyInstance } from './pipeline.js';
import { compileSelectors } from './selectors.js';
import type {
  ExactSkipRule,
  MaybePromise,
  NamedSelector,
  StateCarrier,
  Tenancy,
  TenancyDescription,
  TenantAdmission,
  TenantCacheConfig,
  TenantCacheStoreOptions,
  TenantEvent,
  TenantLimitsConfig,
  TenantLookupInput,
  TenantLookupResult,
  TenantRequest,
  TenantScopeLookupInput,
  TenantScopeResult,
  TenantStore,
} from './types.js';

const DEFAULT_TIMEOUT_MS = 5_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
const DEFAULT_MAX_IN_FLIGHT = 1_000;

interface BuilderState {
  readonly name: string;
  readonly selectors: readonly NamedSelector[];
  readonly scopes: readonly string[];
  readonly schema: StandardSchemaSnapshot | undefined;
  readonly regions: readonly string[] | undefined;
  readonly cells: readonly string[] | undefined;
  readonly resolve: ((input: TenantLookupInput) => unknown) | undefined;
  readonly resolveScope: ((input: TenantScopeLookupInput<unknown>) => unknown) | undefined;
  readonly admit: ((tenant: Tenant<unknown>, req: TenantRequest) => unknown) | undefined;
  readonly cacheConfig: TenantCacheConfig | undefined;
  readonly cacheStore: TenantStore | undefined;
  readonly cacheStoreOpts: TenantCacheStoreOptions | undefined;
  readonly limits: TenantLimitsConfig | undefined;
  readonly denyMode: '403' | '404';
  readonly skipRules: readonly ExactSkipRule[];
  readonly onEvent: ((event: TenantEvent, ctx?: StateCarrier) => unknown) | undefined;
}

export interface TenancyBuilder<
  TSource extends string = never,
  TKind extends string = string,
  TInput = unknown,
  TOutput = Record<string, unknown>,
  THasSchema extends boolean = false,
> {
  from<const S extends readonly NamedSelector[]>(
    ...selectors: S
  ): TenancyBuilder<
    TSource | (S[number] extends NamedSelector<infer N> ? N : never),
    TKind,
    TInput,
    TOutput,
    THasSchema
  >;
  scopes<const K extends readonly string[]>(
    ...kinds: K
  ): TenancyBuilder<TSource, K[number], TInput, TOutput, THasSchema>;
  schema<S extends StandardSchemaV1>(
    validator: S
  ): TenancyBuilder<TSource, TKind, InferInput<S>, InferOutput<S>, true>;
  regions(...allowedRegions: readonly string[]): TenancyBuilder<TSource, TKind, TInput, TOutput, THasSchema>;
  cells(...allowedCells: readonly string[]): TenancyBuilder<TSource, TKind, TInput, TOutput, THasSchema>;
  resolve<TInferred = TInput>(
    fn: (
      input: TenantLookupInput<TSource, TKind>
    ) => MaybePromise<TenantLookupResult<THasSchema extends true ? TInput : TInferred, TKind>>
  ): THasSchema extends true
    ? TenancyBuilder<TSource, TKind, TInput, TOutput, true>
    : TenancyBuilder<TSource, TKind, TInferred, TInferred>;
  resolveScope(
    fn: (input: TenantScopeLookupInput<TOutput, TKind>) => MaybePromise<TenantScopeResult<TKind>>
  ): TenancyBuilder<TSource, TKind, TInput, TOutput, THasSchema>;
  admit(
    fn: (tenant: Tenant<TOutput, TKind>, req: TenantRequest) => MaybePromise<TenantAdmission>
  ): TenancyBuilder<TSource, TKind, TInput, TOutput, THasSchema>;
  cache(config: TenantCacheConfig): TenancyBuilder<TSource, TKind, TInput, TOutput, THasSchema>;
  cacheStore(
    store: TenantStore,
    options?: TenantCacheStoreOptions
  ): TenancyBuilder<TSource, TKind, TInput, TOutput, THasSchema>;
  limits(config: TenantLimitsConfig): TenancyBuilder<TSource, TKind, TInput, TOutput, THasSchema>;
  denyMode(mode: '403' | '404'): TenancyBuilder<TSource, TKind, TInput, TOutput, THasSchema>;
  skip(...rules: readonly ExactSkipRule[]): TenancyBuilder<TSource, TKind, TInput, TOutput, THasSchema>;
  onEvent(
    fn: (event: TenantEvent, ctx?: StateCarrier) => void
  ): TenancyBuilder<TSource, TKind, TInput, TOutput, THasSchema>;
  build(): Tenancy<TOutput, TKind>;
}

async function runSchemaValidation(
  snapshot: StandardSchemaSnapshot,
  data: unknown
): Promise<unknown> {
  let result: { readonly value: unknown } | { readonly issues: unknown };
  try {
    result = (await runStandardSchemaSnapshot(
      snapshot,
      data,
      (value) => ({ value }),
      (issues) => ({ issues })
    )) as typeof result;
  } catch (cause) {
    throw invalidRecordError('Tenant schema threw during validation', cause);
  }
  if ('issues' in result) {
    throw invalidRecordError('Tenant data failed schema validation', {
      message: 'Schema validation failed',
      issues: result.issues,
    });
  }
  return result.value;
}

function readSchemaSnapshot(value: unknown): StandardSchemaSnapshot {
  const snapshot = readStandardSchema(value);
  if (snapshot === undefined) {
    throw configError(
      'schema() must implement Standard Schema v1.',
      'Pass a Zod, Valibot, ArkType, or other Standard Schema validator.'
    );
  }
  return snapshot;
}

function makeBuilder(state: BuilderState): TenancyBuilder {
  const next = (patch: Partial<BuilderState>): TenancyBuilder =>
    makeBuilder({ ...state, ...patch });

  return Object.freeze({
    from(...selectors: readonly NamedSelector[]) {
      return next({ selectors: [...state.selectors, ...selectors] });
    },
    scopes(...kinds: readonly string[]) {
      for (const kind of kinds) {
        if (!isId(kind)) throw configError(`Invalid scope kind "${String(kind)}".`);
      }
      return next({ scopes: [...kinds] });
    },
    schema(validator: StandardSchemaV1) {
      return next({ schema: readSchemaSnapshot(validator) });
    },
    regions(...allowedRegions: readonly string[]) {
      for (const region of allowedRegions) {
        if (!isId(region)) throw configError(`Invalid region "${String(region)}".`);
      }
      return next({ regions: [...allowedRegions] });
    },
    cells(...allowedCells: readonly string[]) {
      for (const cell of allowedCells) {
        if (!isId(cell)) throw configError(`Invalid cell "${String(cell)}".`);
      }
      return next({ cells: [...allowedCells] });
    },
    resolve(fn: (input: TenantLookupInput) => unknown) {
      if (typeof fn !== 'function') throw configError('resolve() requires a function.');
      return next({ resolve: fn });
    },
    resolveScope(fn: (input: TenantScopeLookupInput<unknown>) => unknown) {
      if (typeof fn !== 'function') throw configError('resolveScope() requires a function.');
      return next({ resolveScope: fn });
    },
    admit(fn: (tenant: Tenant<unknown>, req: TenantRequest) => unknown) {
      if (typeof fn !== 'function') throw configError('admit() requires a function.');
      return next({ admit: fn });
    },
    cache(config: TenantCacheConfig) {
      if (!isRecord(config)) throw configError('cache() requires a config object.');
      return next({ cacheConfig: config });
    },
    cacheStore(store: TenantStore, options?: TenantCacheStoreOptions) {
      if (!isRecord(store)) throw configError('cacheStore() requires a TenantStore.');
      return next({ cacheStore: store, cacheStoreOpts: options });
    },
    limits(config: TenantLimitsConfig) {
      if (!isRecord(config)) throw configError('limits() requires a config object.');
      return next({ limits: config });
    },
    denyMode(mode: '403' | '404') {
      const value: string = mode;
      if (value !== '403' && value !== '404') {
        throw configError('denyMode() must be "403" or "404".');
      }
      return next({ denyMode: mode });
    },
    skip(...rules: readonly ExactSkipRule[]) {
      return next({ skipRules: [...state.skipRules, ...readList(rules, 'skip') as ExactSkipRule[]] });
    },
    onEvent(fn: (event: TenantEvent, ctx?: StateCarrier) => unknown) {
      if (typeof fn !== 'function') throw configError('onEvent() requires a function.');
      return next({ onEvent: fn });
    },
    build(): Tenancy {
      if (state.resolve === undefined) {
        throw configError(
          'defineTenancy() requires resolve().',
          'Call .resolve(({ source, value, signal }) => okTenant(id, data)) before .build().'
        );
      }
      const { select, signedHooks } = compileSelectors(state.selectors);
      const skip = compileSkip(state.skipRules);
      const limits = state.limits ?? {};
      const timeoutMs = limits.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      if (typeof timeoutMs !== 'number' || !(timeoutMs > 0 && timeoutMs <= MAX_TIMEOUT_MS)) {
        throw configError(`limits.timeoutMs must be > 0 and <= ${String(MAX_TIMEOUT_MS)}.`);
      }
      const maxInFlight = readCount(limits.maxInFlight, 'limits.maxInFlight', DEFAULT_MAX_IN_FLIGHT);
      const coalesce = readFlag(limits.coalesce, 'limits.coalesce', true);
      const owner: TenantOwner = Object.freeze({
        name: state.name,
        masked: state.denyMode === '404',
      });
      const memory = createMemoryCache<Record<string, unknown>>(state.cacheConfig);
      const l2 = createL2Coordinator<Record<string, unknown>>(
        state.cacheStore,
        state.cacheStoreOpts,
        memory?.ttlMs,
        timeoutMs
      );
      const snapshot = state.schema;
      const skipPatterns: string[] = [];
      let skipPredicateCount = 0;
      for (const rule of state.skipRules) {
        if (typeof rule === 'string') skipPatterns.push(rule);
        else skipPredicateCount++;
      }
      const description: TenancyDescription = Object.freeze({
        schema: 'nextrush.tenancy.v1',
        name: state.name,
        selectors: Object.freeze(
          state.selectors.map((selector) =>
            Object.freeze({
              name: selector.name,
              kind: getSelectorKind(selector) ?? 'custom',
            })
          )
        ),
        scopes: Object.freeze([...state.scopes]),
        hasSchema: snapshot !== undefined,
        ...(state.regions === undefined ? {} : { regions: Object.freeze([...state.regions]) }),
        ...(state.cells === undefined ? {} : { cells: Object.freeze([...state.cells]) }),
        hasResolveScope: state.resolveScope !== undefined,
        hasAdmit: state.admit !== undefined,
        denyMode: state.denyMode,
        skipPatterns: Object.freeze(skipPatterns),
        skipPredicateCount,
        cache:
          memory === undefined
            ? false
            : Object.freeze({
                ttlMs: memory.ttlMs,
                ...(memory.negativeTtlMs === undefined ? {} : { negativeTtlMs: memory.negativeTtlMs }),
                maxEntries: memory.maxEntries,
                maxScopeEntries: memory.maxScopeEntries,
              }),
        cacheStore:
          l2 === undefined
            ? false
            : Object.freeze({
                namespace: l2.namespace,
                keyPrefix: l2.keyPrefix,
                ttlMs: l2.ttlMs,
                maxRecordBytes: l2.maxRecordBytes,
                onStoreError: l2.onStoreError,
              }),
        limits: Object.freeze({
          timeoutMs,
          maxInFlight,
          coalesce,
        }),
        errorCodes: TENANT_ERROR_CODES,
      });
      return createTenancyInstance<Record<string, unknown>, string>({
        owner,
        description,
        select,
        signedHooks,
        resolve: state.resolve,
        resolveScope: state.resolveScope,
        validateData: snapshot === undefined ? undefined : (data) => runSchemaValidation(snapshot, data),
        admit: state.admit as ((tenant: Tenant, req: TenantRequest) => TenantAdmission | Promise<TenantAdmission>) | undefined,
        allowedRegions: state.regions === undefined ? undefined : new Set(state.regions),
        allowedCells: state.cells === undefined ? undefined : new Set(state.cells),
        memory,
        l2,
        coalesce,
        timeoutMs,
        maxInFlight,
        skip,
        onEvent: state.onEvent,
      });
    },
  }) as unknown as TenancyBuilder;
}

export function defineTenancy(name = 'tenancy'): TenancyBuilder {
  if (!isSource(name)) {
    throw configError('defineTenancy() name must be a valid non-empty identifier.');
  }
  return makeBuilder({
    name,
    selectors: [],
    scopes: [],
    schema: undefined,
    regions: undefined,
    cells: undefined,
    resolve: undefined,
    resolveScope: undefined,
    admit: undefined,
    cacheConfig: undefined,
    cacheStore: undefined,
    cacheStoreOpts: undefined,
    limits: undefined,
    denyMode: '403',
    skipRules: [],
    onEvent: undefined,
  });
}
