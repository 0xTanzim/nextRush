import {
  ALLOW_CROSS_TENANT_AMBIENT_KEY,
  AUTH_CONTEXT_KEY,
  AUTH_REBIND_HOOK_KEY,
  TENANT_CONTEXT_KEY,
  bindingCoversPath,
  checkTenantAuthScopeBinding,
  readAmbientTenantBinding,
} from '@nextrush/stage-meta';
import type { ScopeNode, Tenant } from '@nextrush/types';
import {
  denialError,
  invalidRecordError,
  maskedNotFoundError,
  notMountedError,
  refConflictError,
  stateConflictError,
} from './errors.js';
import { isId, isRecord, isRegionOrCell, isVersion, readPath } from './isolation.js';
import { strictJsonFreeze } from './json-freeze.js';
import type { StateCarrier, TenantMeta } from './types.js';

export interface TenantOwner {
  readonly name: string;
  readonly masked: boolean;
}

const OWNER = Symbol('nextrush.tenancy.owner');
const MOUNTED = Symbol('nextrush.tenancy.mounted');
const SELECTED = Symbol('nextrush.tenancy.selected');
export const DI_SEALED_KEY = Symbol('nextrush.tenancy.diSealed');
const UNOWNED: TenantOwner = Object.freeze({ name: 'tenancy', masked: false });

export type TenancyInvalidateListener = (tenantId: string | undefined) => void;
const INVALIDATE_LISTENERS = new WeakMap<object, Set<TenancyInvalidateListener>>();

export function subscribeTenancyInvalidate(
  tenancy: object,
  listener: TenancyInvalidateListener
): () => void {
  let set = INVALIDATE_LISTENERS.get(tenancy);
  if (set === undefined) {
    set = new Set<TenancyInvalidateListener>();
    INVALIDATE_LISTENERS.set(tenancy, set);
  }
  set.add(listener);
  const target = set;
  return () => {
    target.delete(listener);
  };
}

export function notifyTenancyInvalidate(tenancy: object, tenantId: string | undefined): void {
  const set = INVALIDATE_LISTENERS.get(tenancy);
  if (set === undefined || set.size === 0) return;
  for (const listener of [...set]) {
    try {
      listener(tenantId);
    } catch {
      continue;
    }
  }
}

export function buildTenant<TData, K extends string = string>(
  tenantId: unknown,
  rawPath: unknown,
  data: unknown,
  owner: TenantOwner = UNOWNED,
  meta?: TenantMeta<K>
): Tenant<TData, K> {
  if (!isId(tenantId)) throw invalidRecordError('Tenant record has an invalid tenantId');
  const path = readPath<K>(rawPath);
  if (path === undefined) throw invalidRecordError('Tenant record has an invalid path');
  const frozen = strictJsonFreeze<TData>(data);
  const tenant: Record<string, unknown> = { tenantId, path, data: frozen };
  if (meta?.region !== undefined) {
    if (!isRegionOrCell(meta.region)) throw invalidRecordError('Tenant record has an invalid region');
    tenant.region = meta.region;
  }
  if (meta?.cell !== undefined) {
    if (!isRegionOrCell(meta.cell)) throw invalidRecordError('Tenant record has an invalid cell');
    tenant.cell = meta.cell;
  }
  if (meta?.version !== undefined) {
    if (!isVersion(meta.version)) throw invalidRecordError('Tenant record has an invalid version');
    tenant.version = meta.version;
  }
  Object.defineProperty(tenant, OWNER, { value: owner });
  return Object.freeze(tenant) as unknown as Tenant<TData, K>;
}

export function buildNarrowedTenant<TData, K extends string = string>(
  root: Tenant<TData, K>,
  nextPath: readonly ScopeNode<K>[],
  owner: TenantOwner
): Tenant<TData, K> {
  const tenant: Record<string, unknown> = {
    tenantId: root.tenantId,
    path: nextPath,
    data: root.data,
  };
  if (root.region !== undefined) tenant.region = root.region;
  if (root.cell !== undefined) tenant.cell = root.cell;
  if (root.version !== undefined) tenant.version = root.version;
  Object.defineProperty(tenant, OWNER, { value: owner });
  return Object.freeze(tenant) as unknown as Tenant<TData, K>;
}

export function ownerOf(value: unknown): TenantOwner | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  return (value as { readonly [OWNER]?: TenantOwner })[OWNER];
}

export function adoptTenant<TData, K extends string = string>(value: unknown): Tenant<TData, K> {
  if (ownerOf(value) !== undefined) return value as Tenant<TData, K>;
  if (!isRecord(value)) throw invalidRecordError('Tenant record must be an object');
  return buildTenant<TData, K>(value.tenantId, value.path, value.data, UNOWNED, {
    ...(value.region === undefined ? {} : { region: value.region as string }),
    ...(value.cell === undefined ? {} : { cell: value.cell as string }),
    ...(value.version === undefined ? {} : { version: value.version as number }),
  });
}

function readSlot(ctx: StateCarrier, key: symbol): unknown {
  const state: unknown = ctx.state;
  if (typeof state !== 'object' || state === null || !Object.hasOwn(state, key)) return undefined;
  return ctx.state[key];
}

function writeSlot(ctx: StateCarrier, key: symbol, value: unknown): void {
  try {
    Object.defineProperty(ctx.state, key, { value, enumerable: false, configurable: true });
  } catch (cause) {
    throw stateConflictError(cause);
  }
}

export function sealTenantDiRead(ctx: StateCarrier): void {
  writeSlot(ctx, DI_SEALED_KEY, true);
}

export function isTenantDiSealed(ctx: StateCarrier): boolean {
  return readSlot(ctx, DI_SEALED_KEY) === true;
}

export function hasForeignTenant(ctx: StateCarrier, owner: TenantOwner): boolean {
  const stored = readSlot(ctx, TENANT_CONTEXT_KEY);
  return stored !== undefined && ownerOf(stored) !== owner;
}

export function assertSameSelection(ctx: StateCarrier, key: string): void {
  if (readSlot(ctx, SELECTED) !== key) throw refConflictError();
}

export function storeTenant(ctx: StateCarrier, tenant: object, owner: TenantOwner, key: string): void {
  if (hasForeignTenant(ctx, owner)) throw stateConflictError();
  if (readSlot(ctx, TENANT_CONTEXT_KEY) !== undefined) assertSameSelection(ctx, key);
  writeSlot(ctx, SELECTED, key);
  writeSlot(ctx, TENANT_CONTEXT_KEY, tenant);
}

export function storeNarrowedTenant(ctx: StateCarrier, tenant: object, owner: TenantOwner): void {
  if (hasForeignTenant(ctx, owner)) throw stateConflictError();
  writeSlot(ctx, TENANT_CONTEXT_KEY, tenant);
}

export function markMounted(ctx: StateCarrier, owner: TenantOwner): void {
  writeSlot(ctx, MOUNTED, owner);
}

export function readOwned<TData, K extends string = string>(
  ctx: StateCarrier,
  owner: TenantOwner
): Tenant<TData, K> | undefined {
  const stored = readSlot(ctx, TENANT_CONTEXT_KEY);
  return ownerOf(stored) === owner ? (stored as Tenant<TData, K>) : undefined;
}

function missingTenant(mounted: unknown): Error {
  if (mounted === undefined) return notMountedError();
  return (mounted as TenantOwner).masked
    ? maskedNotFoundError()
    : denialError(404, 'TENANT_REQUIRED', 'Tenant required');
}

export function requireOwned<TData, K extends string = string>(
  ctx: StateCarrier,
  owner: TenantOwner
): Tenant<TData, K> {
  const tenant = readOwned<TData, K>(ctx, owner);
  if (tenant !== undefined) return tenant;
  throw missingTenant(readSlot(ctx, MOUNTED) === owner ? owner : undefined);
}

function isForeignTenant(ctx: StateCarrier, raw: unknown): boolean {
  try {
    if (!isRecord(raw) || !Object.isFrozen(raw)) return false;
    if (!['tenantId', 'path', 'data'].every((field) => Object.hasOwn(raw, field))) return false;
    const { tenantId, path } = raw;
    return (
      isId(tenantId) &&
      Array.isArray(path) &&
      readPath(path) !== undefined &&
      readAmbientTenantBinding(ctx.state) !== undefined
    );
  } catch {
    return false;
  }
}

export function getTenant<TData = Record<string, unknown>, K extends string = string>(
  ctx: StateCarrier
): Tenant<TData, K> | undefined {
  const stored = readSlot(ctx, TENANT_CONTEXT_KEY);
  if (stored === undefined) return undefined;
  if (ownerOf(stored) !== undefined || isForeignTenant(ctx, stored)) {
    return stored as Tenant<TData, K>;
  }
  return undefined;
}

export function requireTenant<TData = Record<string, unknown>, K extends string = string>(
  ctx: StateCarrier
): Tenant<TData, K> {
  const tenant = getTenant<TData, K>(ctx);
  if (tenant !== undefined) return tenant;
  throw missingTenant(readSlot(ctx, MOUNTED));
}

export function rebindAuthIfPresent(ctx: StateCarrier, tenant: Tenant<unknown>): void {
  const auth = readSlot(ctx, AUTH_CONTEXT_KEY);
  if (auth === undefined || auth === null) return;
  if (!isRecord(auth)) return;
  if (auth.status !== 'authenticated' && auth.authenticated !== true) return;
  if (readSlot(ctx, ALLOW_CROSS_TENANT_AMBIENT_KEY) === true) return;
  const hook = readSlot(ctx, AUTH_REBIND_HOOK_KEY);
  if (typeof hook !== 'function') {
    throw stateConflictError();
  }
  (hook as (nextTenant: Tenant<unknown>) => void)(tenant);
}

export function rebindAuthOnEnter(ctx: StateCarrier, tenant: Tenant<unknown>): void {
  const auth = readSlot(ctx, AUTH_CONTEXT_KEY);
  if (auth === undefined || auth === null || !isRecord(auth)) return;
  if (auth.status !== 'authenticated' && auth.authenticated !== true) return;
  if (readSlot(ctx, ALLOW_CROSS_TENANT_AMBIENT_KEY) === true) return;
  if (!Array.isArray(auth.grants)) return;
  const hook = readSlot(ctx, AUTH_REBIND_HOOK_KEY);
  if (typeof hook === 'function') {
    (hook as (nextTenant: Tenant<unknown>) => void)(tenant);
  }
}

export function findAuthMismatch(ctx: StateCarrier, tenant: Tenant<unknown>): string | undefined {
  if (readSlot(ctx, ALLOW_CROSS_TENANT_AMBIENT_KEY) === true) return undefined;
  const auth = readSlot(ctx, AUTH_CONTEXT_KEY);
  if (auth === undefined || auth === null) return undefined;
  try {
    if (!isRecord(auth)) return 'invalid_auth_context';
    if (auth.status !== 'authenticated' && auth.authenticated !== true) return undefined;
    const scope = auth.scope;
    const hasGrants = Array.isArray(auth.grants);
    if (hasGrants) {
      const grants = auth.grants as readonly unknown[];
      const matchesTenant = grants.some((g) => isRecord(g) && g.tenantId === tenant.tenantId);
      if (!matchesTenant) return 'tenant_mismatch';
      const matchesPath = grants.some(
        (g) =>
          isRecord(g) &&
          typeof g.tenantId === 'string' &&
          Array.isArray(g.path) &&
          bindingCoversPath(
            {
              tenantId: g.tenantId,
              path: g.path as readonly ScopeNode[],
              ...(typeof g.inherit === 'boolean' ? { inherit: g.inherit } : {}),
            },
            tenant.tenantId,
            tenant.path
          )
      );
      if (!matchesPath) return 'path_mismatch';
    }
    if (scope === undefined || scope === null) {
      return hasGrants ? undefined : 'unscoped_auth_on_ambient_tenant';
    }
    if (!isRecord(scope)) return 'invalid_auth_scope';
    return checkTenantAuthScopeBinding(tenant, scope)?.reason;
  } catch {
    return 'invalid_auth_scope';
  }
}
