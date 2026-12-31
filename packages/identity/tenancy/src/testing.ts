import { TENANT_CONTEXT_KEY } from '@nextrush/stage-meta';
import type { ScopeNode, Tenant } from '@nextrush/types';
import { buildTenant } from './context.js';
import type { StateCarrier, TenantStore } from './types.js';

export interface TestTenantOverrides<TData = Record<string, unknown>, K extends string = string> {
  readonly tenantId?: string;
  readonly path?: readonly ScopeNode<K>[];
  readonly data?: TData;
  readonly region?: string;
  readonly cell?: string;
  readonly version?: number;
}

export function createTestTenant<TData = Record<string, unknown>, K extends string = string>(
  overrides: TestTenantOverrides<TData, K> = {}
): Tenant<TData, K> {
  return buildTenant<TData, K>(
    overrides.tenantId ?? 'tenant-test',
    overrides.path,
    Object.hasOwn(overrides, 'data') && overrides.data !== undefined ? overrides.data : {},
    undefined,
    {
      ...(overrides.region === undefined ? {} : { region: overrides.region }),
      ...(overrides.cell === undefined ? {} : { cell: overrides.cell }),
      ...(overrides.version === undefined ? {} : { version: overrides.version }),
    }
  );
}

export function seedTestTenant<TData, K extends string = string>(
  ctx: StateCarrier,
  tenant: Tenant<TData, K>
): Tenant<TData, K> {
  Object.defineProperty(ctx.state, TENANT_CONTEXT_KEY, {
    value: tenant,
    enumerable: false,
    configurable: true,
  });
  return tenant;
}

export interface MemoryTenantStore extends TenantStore {
  readonly size: number;
  setError(error: Error | undefined): void;
  snapshot(): ReadonlyMap<string, string>;
}

export function createMemoryTenantStore(options?: { readonly namespace?: string }): MemoryTenantStore {
  const namespace = options?.namespace ?? 'test-v1';
  const entries = new Map<string, string>();
  const byTenant = new Map<string, Set<string>>();
  let injectedError: Error | undefined;

  const checkError = (): void => {
    if (injectedError !== undefined) throw injectedError;
  };

  return {
    namespace,
    get size() {
      return entries.size;
    },
    setError(error) {
      injectedError = error;
    },
    snapshot() {
      return new Map(entries);
    },
    get(key) {
      checkError();
      return Promise.resolve(entries.get(key));
    },
    set(key, value, opts) {
      checkError();
      entries.set(key, value);
      let set = byTenant.get(opts.tenantId);
      if (set === undefined) {
        set = new Set<string>();
        byTenant.set(opts.tenantId, set);
      }
      set.add(key);
      return Promise.resolve();
    },
    invalidate(opts) {
      checkError();
      if (opts.tenantId === undefined) {
        entries.clear();
        byTenant.clear();
        return Promise.resolve();
      }
      const keys = byTenant.get(opts.tenantId);
      if (keys !== undefined) {
        for (const key of keys) entries.delete(key);
        byTenant.delete(opts.tenantId);
      }
      return Promise.resolve();
    },
  };
}
