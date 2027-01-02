import type { Tenant } from '@nextrush/types';
import { subscribeTenancyInvalidate } from './context.js';
import { configError, poolClosedError, poolOverloadedError, poolTimeoutError } from './errors.js';
import { readCount } from './isolation.js';
import type { MaybePromise, Tenancy } from './types.js';

const DEFAULT_MAX_ENTRIES = 64;

type EntryState = 'initializing' | 'active' | 'draining' | 'disposed';

export interface TenantResourcePoolError {
  readonly stage: 'create' | 'dispose';
  readonly key: string;
  readonly error: unknown;
}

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
  readonly maxLiveEntries?: number;
  readonly createTimeoutMs?: number;
  readonly disposeTimeoutMs?: number;
  readonly idleTtlMs?: number;
  readonly onError?: (info: TenantResourcePoolError) => void;
  readonly invalidateMatch?: (tenantId: string, poolKey: string) => boolean;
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
  readonly tenantIds: Set<string>;
  state: EntryState;
  activeLeases: number;
  waitingCount: number;
  readonly initController: AbortController;
  createTimer: ReturnType<typeof setTimeout> | undefined;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  resource: TResource | undefined;
  resourceReady: boolean;
  readonly ready: Promise<TResource>;
  drainPromise: Promise<void> | undefined;
  resolveDrain: (() => void) | undefined;
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  const handle = timer as { unref?: () => void };
  if (typeof handle.unref === 'function') handle.unref();
}

function readOptionalPositiveMs(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw configError(`${label} must be a positive finite number.`);
  }
  return value;
}

function toRejectionError(reason: unknown, fallbackMessage: string): Error {
  if (reason instanceof Error) return reason;
  return new DOMException(typeof reason === 'string' ? reason : fallbackMessage, 'AbortError');
}

function abortReasonOf(signal: AbortSignal): Error {
  return toRejectionError(signal.reason, 'The operation was aborted.');
}

function ignore(): undefined {
  return undefined;
}

export function createTenantResourcePool<
  TData,
  K extends string,
  TResource,
>(
  tenancy: Tenancy<TData, K>,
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
  const maxLiveEntries = readCount(options.maxLiveEntries, 'maxLiveEntries', maxEntries);
  if (maxLiveEntries < maxEntries) {
    throw configError('maxLiveEntries must be greater than or equal to maxEntries.');
  }
  const createTimeoutMs = readOptionalPositiveMs(options.createTimeoutMs, 'createTimeoutMs');
  const disposeTimeoutMs = readOptionalPositiveMs(options.disposeTimeoutMs, 'disposeTimeoutMs');
  const idleTtlMs = readOptionalPositiveMs(options.idleTtlMs, 'idleTtlMs');
  if (options.onError !== undefined && typeof options.onError !== 'function') {
    throw configError('onError must be a function.');
  }
  if (options.invalidateMatch !== undefined && typeof options.invalidateMatch !== 'function') {
    throw configError('invalidateMatch must be a function.');
  }

  const onError = options.onError;
  const invalidateMatch = options.invalidateMatch;
  const entries = new Map<string, PoolEntry<TResource>>();
  const draining = new Set<PoolEntry<TResource>>();
  const unsettled = new Set<PoolEntry<TResource>>();
  let closed = false;
  let closePromise: Promise<void> | undefined;

  const reportError = (stage: 'create' | 'dispose', key: string, error: unknown): void => {
    if (onError === undefined) return;
    try {
      onError({ stage, key, error });
    } catch {
      return;
    }
  };

  const clearIdleTimer = (entry: PoolEntry<TResource>): void => {
    if (entry.idleTimer !== undefined) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = undefined;
    }
  };

  const clearCreateTimer = (entry: PoolEntry<TResource>): void => {
    if (entry.createTimer !== undefined) {
      clearTimeout(entry.createTimer);
      entry.createTimer = undefined;
    }
  };

  const scheduleIdleTimer = (entry: PoolEntry<TResource>): void => {
    if (idleTtlMs === undefined || entry.state !== 'active') return;
    if (entry.activeLeases > 0 || entry.waitingCount > 0) return;
    clearIdleTimer(entry);
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = undefined;
      if (entry.state === 'active' && entry.activeLeases === 0 && entry.waitingCount === 0) {
        void drainEntry(entry);
      }
    }, idleTtlMs);
    unrefTimer(entry.idleTimer);
  };

  const finishDrain = (entry: PoolEntry<TResource>): void => {
    clearIdleTimer(entry);
    clearCreateTimer(entry);
    draining.delete(entry);
    const resolve = entry.resolveDrain;
    entry.resolveDrain = undefined;
    resolve?.();
  };

  const disposeEntry = (entry: PoolEntry<TResource>): void => {
    if (entry.state === 'disposed') return;
    entry.state = 'disposed';
    clearIdleTimer(entry);
    clearCreateTimer(entry);
    if (!entry.resourceReady) {
      finishDrain(entry);
      return;
    }
    draining.add(entry);
    const resource = entry.resource as TResource;
    entry.resource = undefined;
    let settled = false;
    let disposeTimer: ReturnType<typeof setTimeout> | undefined;
    unsettled.add(entry);
    const done = (): void => {
      if (settled) return;
      settled = true;
      if (disposeTimer !== undefined) clearTimeout(disposeTimer);
      finishDrain(entry);
    };
    if (disposeTimeoutMs !== undefined) {
      disposeTimer = setTimeout(() => {
        reportError('dispose', entry.key, poolTimeoutError('dispose', entry.key, disposeTimeoutMs));
        done();
      }, disposeTimeoutMs);
      unrefTimer(disposeTimer);
    }
    Promise.resolve()
      .then(() => options.dispose(resource, entry.key))
      .then(
        () => {
          unsettled.delete(entry);
          done();
        },
        (err: unknown) => {
          unsettled.delete(entry);
          reportError('dispose', entry.key, err);
          done();
        }
      );
  };

  const drainEntry = (entry: PoolEntry<TResource>): Promise<void> => {
    if (entry.state === 'disposed') return Promise.resolve();
    if (entry.drainPromise !== undefined) return entry.drainPromise;
    clearIdleTimer(entry);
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
    } else if (entry.activeLeases === 0 && entry.waitingCount === 0) {
      scheduleIdleTimer(entry);
      evictIfNeeded();
    }
  };

  const findIdleVictim = (): PoolEntry<TResource> | undefined => {
    for (const victim of entries.values()) {
      if (victim.activeLeases === 0 && victim.waitingCount === 0) {
        return victim;
      }
    }
    return undefined;
  };

  const evictIfNeeded = (): void => {
    if (entries.size <= maxEntries) return;
    for (const victim of [...entries.values()]) {
      if (entries.size <= maxEntries) break;
      if (victim.activeLeases > 0 || victim.waitingCount > 0) continue;
      void drainEntry(victim);
    }
  };

  const waitForDrain = (promise: Promise<void>, signal: AbortSignal | undefined): Promise<void> => {
    if (signal === undefined) return promise;
    if (signal.aborted) return Promise.reject(abortReasonOf(signal));
    return new Promise<void>((resolve, reject) => {
      const onAbort = (): void => {
        reject(abortReasonOf(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        () => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        },
        (err: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(toRejectionError(err, 'Pool resource drain failed.'));
        }
      );
    });
  };

  const createEntry = (poolKey: string, tenant: Tenant<TData, K>): PoolEntry<TResource> => {
    let resolveReady: (res: TResource) => void = ignore;
    let rejectReady: (err: unknown) => void = ignore;
    const ready = new Promise<TResource>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    ready.catch(ignore);
    const initController = new AbortController();

    const entry: PoolEntry<TResource> = {
      key: poolKey,
      tenantIds: new Set<string>([tenant.tenantId]),
      state: 'initializing',
      activeLeases: 0,
      waitingCount: 0,
      initController,
      createTimer: undefined,
      idleTimer: undefined,
      resource: undefined,
      resourceReady: false,
      ready,
      drainPromise: undefined,
      resolveDrain: undefined,
    };

    entries.set(poolKey, entry);

    if (createTimeoutMs !== undefined) {
      entry.createTimer = setTimeout(() => {
        entry.createTimer = undefined;
        if (entry.resourceReady || entry.state === 'disposed') return;
        const err = poolTimeoutError('create', poolKey, createTimeoutMs);
        reportError('create', poolKey, err);
        entries.delete(poolKey);
        entry.state = 'draining';
        unsettled.add(entry);
        initController.abort(err);
        rejectReady(err);
        finishDrain(entry);
      }, createTimeoutMs);
      unrefTimer(entry.createTimer);
    }

    Promise.resolve()
      .then(() => options.create(tenant, { signal: initController.signal }))
      .then(
        (resource) => {
          clearCreateTimer(entry);
          unsettled.delete(entry);
          entry.resource = resource;
          entry.resourceReady = true;
          if (entry.state === 'draining' || entry.state === 'disposed') {
            if (entry.state === 'disposed') {
              entry.state = 'draining';
            }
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
          clearCreateTimer(entry);
          unsettled.delete(entry);
          if (entries.get(poolKey) === entry) {
            entries.delete(poolKey);
          }
          entry.state = 'disposed';
          finishDrain(entry);
          reportError('create', poolKey, err);
          rejectReady(err);
        }
      );

    evictIfNeeded();
    return entry;
  };

  const awaitEntryReady = (entry: PoolEntry<TResource>, signal: AbortSignal | undefined): Promise<TResource> => {
    if (signal === undefined) {
      entry.waitingCount++;
      return entry.ready.finally(() => {
        entry.waitingCount--;
      });
    }
    entry.waitingCount++;
    return new Promise<TResource>((resolve, reject) => {
      let settled = false;
      const cleanup = (): void => {
        if (settled) return;
        settled = true;
        entry.waitingCount--;
        signal.removeEventListener('abort', onAbort);
      };
      const onAbort = (): void => {
        const reason = abortReasonOf(signal);
        cleanup();
        if (entry.waitingCount === 0 && entry.state === 'initializing') {
          void drainEntry(entry);
          entry.initController.abort(reason);
        }
        reject(reason);
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      entry.ready.then(
        (resource) => {
          if (settled) return;
          cleanup();
          resolve(resource);
        },
        (err: unknown) => {
          if (settled) return;
          cleanup();
          reject(toRejectionError(err, 'Pool resource initialization failed.'));
        }
      );
    });
  };

  const unsubscribe = subscribeTenancyInvalidate(tenancy, (tenantId) => {
    if (closed) return;
    if (tenantId === undefined) {
      for (const entry of [...entries.values()]) {
        void drainEntry(entry);
      }
      return;
    }
    for (const entry of [...entries.values()]) {
      const shouldDrain =
        invalidateMatch !== undefined
          ? invalidateMatch(tenantId, entry.key)
          : entry.tenantIds.size === 1 && entry.tenantIds.has(tenantId);
      if (shouldDrain) {
        void drainEntry(entry);
      }
    }
  });

  const isClosed = (): boolean => closed;
  return Object.freeze({
    async use<R>(
      tenant: Tenant<TData, K>,
      fn: (resource: TResource) => MaybePromise<R>,
      opts?: { readonly signal?: AbortSignal }
    ): Promise<R> {
      if (isClosed()) throw poolClosedError();
      const signal = opts?.signal;
      if (signal?.aborted) throw abortReasonOf(signal);
      const poolKey = options.key(tenant);
      let entry = entries.get(poolKey);
      const liveCount = (): number => {
        let count = entries.size + draining.size;
        for (const pending of unsettled) {
          if (!draining.has(pending) && entries.get(pending.key) !== pending) count++;
        }
        return count;
      };
      if (entry === undefined) {
        while (liveCount() >= maxLiveEntries) {
          const victim = findIdleVictim();
          if (victim === undefined) {
            throw poolOverloadedError(maxLiveEntries);
          }
          await waitForDrain(drainEntry(victim), signal);
          if (isClosed()) throw poolClosedError();
          if (signal?.aborted) throw abortReasonOf(signal);
          entry = entries.get(poolKey);
          if (entry !== undefined) break;
        }
      }
      if (entry !== undefined) {
        clearIdleTimer(entry);
        entries.delete(poolKey);
        entries.set(poolKey, entry);
        entry.tenantIds.add(tenant.tenantId);
      } else {
        entry = createEntry(poolKey, tenant);
      }
      entry.activeLeases++;
      let resource: TResource;
      try {
        resource = await awaitEntryReady(entry, signal);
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
      unsubscribe();
      const pending: Promise<void>[] = [];
      for (const entry of [...entries.values()]) {
        clearIdleTimer(entry);
        const wasInitializing = entry.state === 'initializing';
        pending.push(drainEntry(entry));
        if (wasInitializing) {
          entry.initController.abort(poolClosedError());
        }
      }
      for (const entry of [...draining]) {
        clearIdleTimer(entry);
        if (entry.drainPromise !== undefined) pending.push(entry.drainPromise);
      }
      closePromise = Promise.all(pending).then(() => undefined);
      return closePromise;
    },
  });
}
