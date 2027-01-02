import { NextRushError } from '@nextrush/errors';
import { detectInstallCommand } from './peer-guard.js';
import { describeMissingTenancyPeerError } from './tenancy-peer-guard.js';

type TenancyModule = typeof import('@nextrush/tenancy');

let tenancyPkg: TenancyModule;

try {
  tenancyPkg = await import('@nextrush/tenancy');
} catch (err) {
  const guardedMessage = describeMissingTenancyPeerError(err);
  if (guardedMessage === null) throw err;
  throw new NextRushError(guardedMessage, {
    code: 'TENANCY_PEER_MISSING',
    status: 500,
    fix: `Run \`${detectInstallCommand()} @nextrush/tenancy\` and retry.`,
    cause: err,
  });
}

export const TENANT_CONTEXT_KEY: typeof tenancyPkg.TENANT_CONTEXT_KEY = tenancyPkg.TENANT_CONTEXT_KEY;
export const TenantError = tenancyPkg.TenantError;
export type TenantError = import('@nextrush/tenancy').TenantError;

export const createTenantResourcePool = tenancyPkg.createTenantResourcePool;
export const customDomain = tenancyPkg.customDomain;
export const customSource = tenancyPkg.customSource;
export const defineTenancy = tenancyPkg.defineTenancy;
export const getTenant = tenancyPkg.getTenant;
export const header = tenancyPkg.header;
export const isTenantError = tenancyPkg.isTenantError;
export const okTenant = tenancyPkg.okTenant;
export const pathParam = tenancyPkg.pathParam;
export const pathSegment = tenancyPkg.pathSegment;
export const requireTenant = tenancyPkg.requireTenant;
export const subdomain = tenancyPkg.subdomain;
export const tenantDenied = tenancyPkg.tenantDenied;
export const tenantKey = tenancyPkg.tenantKey;
export const tenantNotFound = tenancyPkg.tenantNotFound;

export type {
  CustomDomainSelectorOptions,
  DenyStatus,
  ExactSkipRule,
  HeaderSelectorOptions,
  InferTenant,
  NamedSelector,
  NarrowOptions,
  PathParamSelectorOptions,
  PathSegmentSelectorOptions,
  ScopeNode,
  StateCarrier,
  StoreErrorPolicy,
  SubdomainSelectorOptions,
  Tenancy,
  TenancyBuilder,
  TenancyCacheDescription,
  TenancyCacheStoreDescription,
  TenancyDescription,
  TenancyLimitsDescription,
  TenancyMiddlewareOptions,
  TenancySelectorDescription,
  Tenant,
  TenantAdmission,
  TenantCacheConfig,
  TenantCacheStoreOptions,
  TenantDeniedResult,
  TenantErrorCode,
  TenantErrorOptions,
  TenantEvent,
  TenantLimitsConfig,
  TenantLoadOptions,
  TenantLookupInput,
  TenantLookupResult,
  TenantMeta,
  TenantNotFoundResult,
  TenantOkResult,
  TenantRef,
  TenantRequest,
  TenantResourcePool,
  TenantResourcePoolOptions,
  TenantScopeLookupInput,
  TenantScopePath,
  TenantScopeResult,
  TenantSelector,
  TenantStore,
} from '@nextrush/tenancy';
