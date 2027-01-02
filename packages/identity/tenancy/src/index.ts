export { TENANT_CONTEXT_KEY } from '@nextrush/stage-meta';
export type { ScopeNode, Tenant, TenantScopePath } from '@nextrush/types';
export { TenantError, isTenantError, type TenantErrorOptions } from './errors.js';
export { defineTenancy, type TenancyBuilder } from './builder.js';
export {
  customDomain,
  customSource,
  header,
  pathParam,
  pathSegment,
  subdomain,
} from './selectors.js';
export { tenantKey } from './isolation.js';
export { getTenant, requireTenant } from './context.js';
export {
  createTenantResourcePool,
  type TenantResourcePool,
  type TenantResourcePoolOptions,
} from './pool.js';
export {
  okTenant,
  tenantDenied,
  tenantNotFound,
  type CustomDomainSelectorOptions,
  type DenyStatus,
  type ExactSkipRule,
  type HeaderSelectorOptions,
  type InferTenant,
  type NamedSelector,
  type NarrowOptions,
  type PathParamSelectorOptions,
  type PathSegmentSelectorOptions,
  type StateCarrier,
  type StoreErrorPolicy,
  type SubdomainSelectorOptions,
  type Tenancy,
  type TenancyCacheDescription,
  type TenancyCacheStoreDescription,
  type TenancyDescription,
  type TenancyLimitsDescription,
  type TenancyMiddlewareOptions,
  type TenancySelectorDescription,
  type TenantAdmission,
  type TenantCacheConfig,
  type TenantCacheStoreOptions,
  type TenantDeniedResult,
  type TenantErrorCode,
  type TenantEvent,
  type TenantLimitsConfig,
  type TenantLoadOptions,
  type TenantLookupInput,
  type TenantLookupResult,
  type TenantMeta,
  type TenantNotFoundResult,
  type TenantOkResult,
  type TenantRef,
  type TenantRequest,
  type TenantScopeLookupInput,
  type TenantScopeResult,
  type TenantSelector,
  type TenantStore,
} from './types.js';
