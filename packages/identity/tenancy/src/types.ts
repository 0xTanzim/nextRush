import type { StandardSchemaV1 } from '@nextrush/schema';
import type { Middleware, ScopeNode, Tenant } from '@nextrush/types';

export type MaybePromise<T> = T | Promise<T>;
export type DenyStatus = 403 | 404 | 423 | 503;
export type StoreErrorPolicy = 'bypass-to-resolve' | 'fail-closed';

export interface StateCarrier {
  readonly state: Record<string | symbol, unknown>;
}

export interface TenantRequest extends StateCarrier {
  readonly method: string;
  readonly path: string;
  readonly originalPath?: string | undefined;
  readonly url?: string | undefined;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly ip?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly raw?: unknown;
  get?(name: string): string | undefined;
}

export interface TenantRef<TSource extends string = string> {
  readonly source: TSource;
  readonly value: string;
}

export interface NamedSelector<TSource extends string = string> {
  readonly name: TSource;
  select(req: TenantRequest): TenantRef<TSource> | undefined;
}

export type TenantSelector<TSource extends string = string> = NamedSelector<TSource>;

export interface SubdomainSelectorOptions<TSource extends string = 'subdomain'> {
  readonly rootDomain: string;
  readonly reserved?: readonly string[];
  readonly allowNestedSubdomains?: boolean;
  readonly trustProxy?: boolean;
  readonly name?: TSource;
}

export interface CustomDomainSelectorOptions<TSource extends string = 'custom-domain'> {
  readonly ignoreDomains?: readonly string[];
  readonly trustProxy?: boolean;
  readonly name?: TSource;
}

export interface PathParamSelectorOptions<TSource extends string = string> {
  readonly maxLength?: number;
  readonly name?: TSource;
}

export interface PathSegmentSelectorOptions<TSource extends string = string> {
  readonly prefix?: string;
  readonly maxLength?: number;
  readonly name?: TSource;
}

export interface HeaderSelectorOptions<TSource extends string = string> {
  readonly maxLength?: number;
  readonly name?: TSource;
  readonly forbidWhenCookiePresent?: boolean | readonly string[];
}

export interface TenantMeta<K extends string = string> {
  readonly path?: readonly ScopeNode<K>[];
  readonly region?: string;
  readonly cell?: string;
  readonly version?: number;
}

export interface TenantOkResult<TData = Record<string, unknown>, K extends string = string> {
  readonly status: 'ok';
  readonly tenantId: string;
  readonly path?: readonly ScopeNode<K>[];
  readonly data: TData;
  readonly region?: string;
  readonly cell?: string;
  readonly version?: number;
}

export interface TenantNotFoundResult {
  readonly status: 'not_found';
}

export interface TenantDeniedResult {
  readonly status: 'denied';
  readonly code: string;
  readonly httpStatus?: DenyStatus;
  readonly message?: string;
}

export type TenantLookupResult<TData = Record<string, unknown>, K extends string = string> =
  | TenantOkResult<TData, K>
  | TenantNotFoundResult
  | TenantDeniedResult;

export type TenantScopeResult<K extends string = string> =
  | readonly ScopeNode<K>[]
  | TenantNotFoundResult
  | TenantDeniedResult
  | null
  | undefined;

export interface TenantLookupInput<TSource extends string = string, K extends string = string> {
  readonly source: TSource;
  readonly value: string;
  readonly path?: readonly ScopeNode<K>[];
  readonly minVersion?: number;
  readonly actorId?: string;
  readonly signal: AbortSignal;
}

export interface TenantScopeLookupInput<TData = Record<string, unknown>, K extends string = string> {
  readonly tenant: Tenant<TData, K>;
  readonly kind: K;
  readonly value: string;
  readonly signal: AbortSignal;
}

export type TenantAdmission =
  | true
  | {
      readonly allow: false;
      readonly code: string;
      readonly httpStatus?: DenyStatus;
      readonly message?: string;
    }
  | TenantDeniedResult;

export interface TenantCacheConfig {
  readonly ttlMs: number;
  readonly negativeTtlMs?: number;
  readonly maxEntries?: number;
  readonly maxScopeEntries?: number;
  readonly clock?: () => number;
  readonly onInvalidate?: (tenantId: string | undefined) => MaybePromise<void>;
}

export interface TenantStore {
  readonly namespace: string;
  get(key: string): Promise<string | undefined>;
  set(
    key: string,
    value: string,
    opts: { readonly ttlMs: number; readonly tenantId: string }
  ): Promise<void>;
  invalidate(opts: { readonly namespace: string; readonly tenantId?: string }): Promise<void>;
}

export interface TenantCacheStoreOptions {
  readonly ttlMs?: number;
  readonly maxRecordBytes?: number;
  readonly onStoreError?: StoreErrorPolicy;
  readonly onInvalidate?: (tenantId: string | undefined) => MaybePromise<void>;
}

export interface TenantLimitsConfig {
  readonly timeoutMs?: number;
  readonly maxInFlight?: number;
  readonly coalesce?: boolean;
}

export type ExactSkipRule = string | ((req: TenantRequest) => boolean);

export interface TenantEvent {
  readonly type: 'resolved' | 'narrowed' | 'absent' | 'not_found' | 'denied' | 'error';
  readonly stage: 'select' | 'resolve' | 'narrow' | 'region' | 'admit' | 'auth';
  readonly source?: string;
  readonly tenantId?: string;
  readonly region?: string;
  readonly cell?: string;
  readonly version?: number;
  readonly cacheTier?: 'l1' | 'l2' | 'scope' | 'origin';
  readonly durationMs?: number;
  readonly code?: string;
  readonly httpStatus?: number;
  readonly reason?: string;
  readonly cached?: boolean;
}

export interface TenancyMiddlewareOptions {
  readonly optional?: boolean;
  readonly bypassCache?: boolean;
}

export interface NarrowOptions {
  readonly optional?: boolean;
  readonly bypassCache?: boolean;
}

export interface TenantLoadOptions<K extends string = string> {
  readonly path?: readonly ScopeNode<K>[];
  readonly minVersion?: number;
  readonly actorId?: string;
  readonly signal?: AbortSignal;
}

export type TenantErrorCode =
  | 'TENANT_ADMISSION_FAILED'
  | 'TENANT_AUTH_MISMATCH'
  | 'TENANT_CACHE_FAILED'
  | 'TENANT_CLS_NOT_ACTIVE'
  | 'TENANT_CONFIG_INVALID'
  | 'TENANT_ERROR'
  | 'TENANT_IMMUTABLE'
  | 'TENANT_INVALID_IDENTIFIER'
  | 'TENANT_INVALID_RECORD'
  | 'TENANT_NOT_FOUND'
  | 'TENANT_NOT_MOUNTED'
  | 'TENANT_POOL_CLOSED'
  | 'TENANT_POOL_OVERLOADED'
  | 'TENANT_POOL_TIMEOUT'
  | 'TENANT_REQUEST_ABORTED'
  | 'TENANT_RESOLVER_FAILED'
  | 'TENANT_RESOLVER_OVERLOADED'
  | 'TENANT_RESOLVER_STALE_ABANDONED'
  | 'TENANT_RESOLVER_TIMEOUT'
  | 'TENANT_SCOPE_MOVED'
  | 'TENANT_STALE'
  | 'TENANT_STATE_CONFLICT'
  | 'TENANT_TOKEN_INVALID'
  | 'TENANT_WRONG_CELL'
  | 'TENANT_WRONG_REGION';

export interface TenancySelectorDescription {
  readonly name: string;
  readonly kind: string;
}

export interface TenancyCacheDescription {
  readonly ttlMs: number;
  readonly negativeTtlMs?: number;
  readonly maxEntries: number;
  readonly maxScopeEntries: number;
}

export interface TenancyCacheStoreDescription {
  readonly namespace: string;
  readonly keyPrefix: string;
  readonly ttlMs: number;
  readonly maxRecordBytes: number;
  readonly onStoreError: StoreErrorPolicy;
}

export interface TenancyLimitsDescription {
  readonly timeoutMs: number;
  readonly maxInFlight: number;
  readonly coalesce: boolean;
}

export interface TenancyDescription {
  readonly schema: 'nextrush.tenancy.v1';
  readonly name: string;
  readonly selectors: readonly TenancySelectorDescription[];
  readonly scopes: readonly string[];
  readonly hasSchema: boolean;
  readonly regions?: readonly string[];
  readonly cells?: readonly string[];
  readonly hasResolveScope: boolean;
  readonly hasAdmit: boolean;
  readonly denyMode: '403' | '404';
  readonly skipPatterns: readonly string[];
  readonly skipPredicateCount: number;
  readonly cache: false | TenancyCacheDescription;
  readonly cacheStore: false | TenancyCacheStoreDescription;
  readonly limits: TenancyLimitsDescription;
  readonly errorCodes: readonly TenantErrorCode[];
}

export interface Tenancy<TData = Record<string, unknown>, TKind extends string = string> {
  middleware(options?: TenancyMiddlewareOptions): Middleware;
  narrow(
    kind: TKind,
    paramOrSelector: string | ((req: TenantRequest) => string | undefined),
    options?: NarrowOptions
  ): Middleware;
  resolve(ref: TenantRef, signal?: AbortSignal): Promise<Tenant<TData, TKind>>;
  load(tenantId: string, options?: TenantLoadOptions<TKind>): Promise<Tenant<TData, TKind>>;
  get(ctx: StateCarrier): Tenant<TData, TKind> | undefined;
  require(ctx: StateCarrier): Tenant<TData, TKind>;
  invalidate(tenantId?: string): void | Promise<void>;
  invalidateLocal(tenantId?: string): void;
  invalidateLookup(ref: TenantRef): void | Promise<void>;
  invalidateLookupLocal(ref: TenantRef): void;
  describe(): TenancyDescription;
}

export type InferTenant<T> = T extends Tenancy<infer TData, infer TKind>
  ? Tenant<TData, TKind>
  : never;

export type AnyStandardSchema = StandardSchemaV1<unknown, unknown>;

export function okTenant<const TData>(
  tenantId: string,
  data: TData
): TenantOkResult<TData, never>;
export function okTenant<const TData, const K extends string>(
  tenantId: string,
  data: TData,
  meta: TenantMeta<K>
): TenantOkResult<TData, K>;
export function okTenant<const TData, K extends string = string>(
  tenantId: string,
  data: TData,
  meta?: TenantMeta<K>
): TenantOkResult<TData, K> {
  if (meta === undefined) {
    return { status: 'ok', tenantId, data };
  }
  return {
    status: 'ok',
    tenantId,
    data,
    ...(meta.path === undefined ? {} : { path: meta.path }),
    ...(meta.region === undefined ? {} : { region: meta.region }),
    ...(meta.cell === undefined ? {} : { cell: meta.cell }),
    ...(meta.version === undefined ? {} : { version: meta.version }),
  };
}

const NOT_FOUND_RESULT: TenantNotFoundResult = /* @__PURE__ */ Object.freeze({
  status: 'not_found' as const,
});

export function tenantNotFound(): TenantNotFoundResult {
  return NOT_FOUND_RESULT;
}

export function tenantDenied(
  code: string,
  httpStatus: DenyStatus = 403,
  message?: string
): TenantDeniedResult {
  return message === undefined
    ? { status: 'denied', code, httpStatus }
    : { status: 'denied', code, httpStatus, message };
}
