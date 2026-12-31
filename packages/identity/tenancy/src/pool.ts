import type { Tenant } from '@nextrush/types';
import { configError, poolClosedError } from './errors.js';
import { readCount } from './isolation.js';
import type { MaybePromise, Tenancy } from './types.js';

const DEFAULT_MAX_ENTRIES = 64;

type EntryState = 'initializing' | 'active' | 'draining' | 'disposed';

export interface TenantResourcePoolOptions<
  TData,
  K extends string,
  TResource,
> {
  readonly key: (tenant: Tenant<TData, K>) => string;
  readonly create: (
    tenant: Tenant<TData, K>,
    ctx: { readonly signal?: AbortSignal }
  ) => MaybePromise<TResource>;
  readonly dispose: (resource: TResource, key: string) => MaybePromise<void>;
  readonly maxEntries?: number;
}

export interface TenantResourcePool<
  TData,
  K extends string,
  TResource,
> {
  use<R>(
    tenant: Tenant<TData, K>,
    fn: (resource: TResource) => MaybePromise<R>,
    opts?: { readonly signal?: AbortSignal }
  ): Promise<R>;
  invalidate(key?: string): void;
  close(): Promise<void>;
}

interface PoolEntry<TResource> {
  readonly key: string;
  state: EntryState;
  activeLeases: number;
  resource: TResource | undefined;
  resourceReady: boolean;
  readonly ready: Promise<TResource>;
  drainPromise: Promise<void> | undefined;
  resolveDrain: (() => void) | undefined;
}

export function createTenantResourcePool<
  TData,
  K extends string,
  TResource,
>(
  _tenancy: Tenancy<TData, K>,
  options: TenantResourcePoolOptions<TData, K, TResource>
): TenantResourcePool<TData, K, TResource> {
  if (typeof options.key !== 'function') {
    throw configError('createTenantResourcePool() requires a key() function.');
  }
  if (typeof options.create !== 'function') {
    throw configError('createTenantResourcePool() requires a create() function.');
  }
  if (typeof options.dispose !== 'function') {
    throw configError('createTenantResourcePool() requires a dispose() function.');
  }
  const maxEntries = readCount(options.maxEntries, 'maxEntries', DEFAULT_MAX_ENTRIES);

  const entries = new Map<string, PoolEntry<TResource>>();
  const draining = new Set<PoolEntry<TResource>>();
  let closed = false;
  let closePromise: Promise<void> | undefined;

  const disposeEntry = (entry: PoolEntry<TResource>): void => {
    if (entry.state === 'disposed') return;
    entry.state = 'disposed';
    draining.delete(entry);
    if (!entry.resourceReady) {
      entry.resolveDrain?.();
      return;
    }
    const resource = entry.resource as TResource;
    entry.resource = undefined;
    Promise.resolve()
      .then(() => options.dispose(resource, entry.key))
      .then(
        () => {
          entry.resolveDrain?.();
        },
        () => {
          entry.resolveDrain?.();
        }
      );
  };

  const drainEntry = (entry: PoolEntry<TResource>): Promise<void> => {
    if (entry.state === 'disposed') return Promise.resolve();
    if (entry.drainPromise !== undefined) return entry.drainPromise;
    entries.delete(entry.key);
    entry.drainPromise = new Promise<void>((resolve) => {
      entry.resolveDrain = resolve;
    });
    const wasInitializing = entry.state === 'initializing';
    entry.state = 'draining';
    draining.add(entry);
    if (!wasInitializing && entry.activeLeases === 0) {
      disposeEntry(entry);
    }
    return entry.drainPromise;
  };

  const releaseLease = (entry: PoolEntry<TResource>): void => {
    entry.activeLeases--;
    if (entry.state === 'draining' && entry.activeLeases === 0 && entry.resourceReady) {
      disposeEntry(entry);
    }
  };

  const evictIfNeeded = (): void => {
    while (entries.size > maxEntries) {
      const oldest = entries.entries().next();
      if (oldest.done === true) break;
      const [, victim] = oldest.value;
      void drainEntry(victim);
    }
  };

  const createEntry = (poolKey: string, tenant: Tenant<TData, K>, signal: AbortSignal | undefined): PoolEntry<TResource> => {
    let resolveReady: (res: TResource) => void = () => undefined;
    let rejectReady: (err: unknown) => void = () => undefined;
    const ready = new Promise<TResource>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });

    const entry: PoolEntry<TResource> = {
      key: poolKey,
      state: 'initializing',
      activeLeases: 0,
      resource: undefined,
      resourceReady: false,
      ready,
      drainPromise: undefined,
      resolveDrain: undefined,
    };

    entries.set(poolKey, entry);

    Promise.resolve()
      .then(() => options.create(tenant, signal === undefined ? {} : { signal }))
      .then(
        (resource) => {
          entry.resource = resource;
          entry.resourceReady = true;
          if (entry.state === 'draining') {
            resolveReady(resource);
            if (entry.activeLeases === 0) {
              disposeEntry(entry);
            }
          } else {
            entry.state = 'active';
            resolveReady(resource);
          }
        },
        (err: unknown) => {
          if (entries.get(poolKey) === entry) {
            entries.delete(poolKey);
          }
          entry.state = 'disposed';
          draining.delete(entry);
          entry.resolveDrain?.();
          rejectReady(err);
        }
      );

    evictIfNeeded();
    return entry;
  };

  return Object.freeze({
    async use<R>(
      tenant: Tenant<TData, K>,
      fn: (resource: TResource) => MaybePromise<R>,
      opts?: { readonly signal?: AbortSignal }
    ): Promise<R> {
      if (closed) throw poolClosedError();
      const poolKey = options.key(tenant);
      let entry = entries.get(poolKey);
      if (entry !== undefined) {
        entries.delete(poolKey);
        entries.set(poolKey, entry);
      } else {
        entry = createEntry(poolKey, tenant, opts?.signal);
      }
      entry.activeLeases++;
      let resource: TResource;
      try {
        resource = await entry.ready;
      } catch (err) {
        releaseLease(entry);
        throw err;
      }
      try {
        return await fn(resource);
      } finally {
        releaseLease(entry);
      }
    },

    invalidate(key?: string): void {
      if (key === undefined) {
        for (const entry of [...entries.values()]) {
          void drainEntry(entry);
        }
        return;
      }
      const entry = entries.get(key);
      if (entry !== undefined) {
        void drainEntry(entry);
      }
    },

    close(): Promise<void> {
      if (closePromise !== undefined) return closePromise;
      closed = true;
      const pending: Promise<void>[] = [];
      for (const entry of [...entries.values()]) {
        pending.push(drainEntry(entry));
      }
      for (const entry of [...draining]) {
        if (entry.drainPromise !== undefined) pending.push(entry.drainPromise);
      }
      closePromise = Promise.all(pending).then(() => undefined);
      return closePromise;
    },
  });
}
