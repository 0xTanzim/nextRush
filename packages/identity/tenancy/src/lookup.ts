import type { ScopeNode } from '@nextrush/types';
import {
  createRawEnvelope,
  type Denial,
  type L2StoreCoordinator,
  type MemoryCache,
  type Outcome,
} from './cache.js';
import { buildTenant, type TenantOwner } from './context.js';
import {
  abortedError,
  invalidRecordError,
  isTenantError,
  overloadedError,
  resolverFailedError,
  resolverTimeoutError,
  staleAbandonedError,
  type TenantError,
} from './errors.js';
import { isId, isRecord, isRegionOrCell, isVersion, readPath } from './isolation.js';
import type { TenantEvent, TenantLookupInput, TenantRef } from './types.js';

const DENY_STATUSES: ReadonlySet<unknown> = new Set([403, 404, 423, 503]);
const NOT_FOUND: Outcome<never, never> = Object.freeze({ status: 'not_found' });

function ignore(): undefined {
  return undefined;
}

export function readDenial(raw: Readonly<Record<string, unknown>>): Denial | undefined {
  const { code, httpStatus = 403, message } = raw;
  if (!isId(code) || !DENY_STATUSES.has(httpStatus)) return undefined;
  if (message !== undefined && typeof message !== 'string') return undefined;
  return { code, httpStatus: httpStatus as number, message };
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw abortedError(signal.reason);
}

export function waitFor<T>(
  pending: Promise<T>,
  signal: AbortSignal | undefined,
  onLeave?: (err: TenantError) => void
): Promise<T> {
  if (signal === undefined) return pending;
  if (signal.aborted) {
    const err = abortedError(signal.reason);
    onLeave?.(err);
    return Promise.reject(err);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      const err = abortedError(signal.reason);
      reject(err);
      onLeave?.(err);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    pending.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

export async function withDeadline<T>(
  pending: PromiseLike<T>,
  timeoutMs: number,
  signal: AbortSignal | undefined
): Promise<T> {
  const work = Promise.resolve(pending);
  work.catch(ignore);
  throwIfAborted(signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(resolverTimeoutError(timeoutMs));
    }, timeoutMs);
  });
  try {
    return await waitFor(Promise.race([work, deadline]), signal);
  } finally {
    clearTimeout(timer);
  }
}

interface LookupEntry<TData, K extends string> {
  readonly promise: Promise<Outcome<TData, K>>;
  readonly controller: AbortController;
  waiters: number;
  settled: boolean;
  abandoned: boolean;
  readonly abortNow: (err: TenantError) => void;
}

interface PendingWrite {
  readonly tenantId: string;
  readonly writeGen: number;
  readonly done: Promise<void>;
}

export type ScopeOutcome<K extends string = string> =
  | { readonly status: 'ok'; readonly path: readonly ScopeNode<K>[] }
  | { readonly status: 'not_found' }
  | ({ readonly status: 'denied' } & Denial);

interface ScopeEntry<K extends string> {
  readonly promise: Promise<{ readonly outcome: ScopeOutcome<K>; readonly stale: boolean }>;
  readonly controller: AbortController;
  waiters: number;
  settled: boolean;
  abandoned: boolean;
  readonly abortNow: (err: TenantError) => void;
}

export interface LookupCoordinatorOptions<TData, K extends string> {
  readonly owner: TenantOwner;
  readonly resolve: (input: TenantLookupInput<string, K>) => unknown;
  readonly validateData: ((data: unknown) => Promise<unknown>) | undefined;
  readonly memory: MemoryCache<TData, K> | undefined;
  readonly l2: L2StoreCoordinator<TData, K> | undefined;
  readonly coalesce: boolean;
  readonly timeoutMs: number;
  readonly maxInFlight: number;
  readonly onEvent: ((event: TenantEvent) => void) | undefined;
}

export interface LookupCoordinator<TData, K extends string> {
  readonly generation: () => number;
  bumpGeneration(): void;
  clearInFlight(): void;
  clearInFlightKey(key: string): void;
  drainWrites(tenantId: string | undefined, beforeGeneration: number): Promise<void> | undefined;
  lookup(
    ref: TenantRef,
    key: string,
    signal: AbortSignal | undefined,
    opts?: {
      readonly bypassCache?: boolean;
      readonly writeL2?: boolean;
      readonly path?: readonly ScopeNode<K>[];
      readonly minVersion?: number;
      readonly actorId?: string;
    }
  ): Promise<{ readonly outcome: Outcome<TData, K>; readonly cacheTier: 'l1' | 'l2' | 'origin' }>;
  lookupScope(
    scopeKey: string,
    fn: (signal: AbortSignal) => Promise<ScopeOutcome<K>>,
    signal: AbortSignal | undefined,
    bypassCache: boolean
  ): Promise<{ readonly outcome: ScopeOutcome<K>; readonly stale: boolean }>;
}

export function createLookupCoordinator<TData, K extends string>(
  opts: LookupCoordinatorOptions<TData, K>
): LookupCoordinator<TData, K> {
  const inFlight = new Map<string, LookupEntry<TData, K>>();
  const scopeInFlight = new Map<string, ScopeEntry<K>>();
  const pendingWrites = new Set<PendingWrite>();
  let active = 0;
  let generation = 0;

  const emitStaleAbandoned = (source: string): void => {
    if (opts.onEvent === undefined) return;
    const err = staleAbandonedError();
    opts.onEvent({
      type: 'error',
      stage: 'resolve',
      source,
      code: err.code,
      httpStatus: err.status,
      reason: err.message,
    });
  };

  const emitStoreError = (source: string, err: unknown): void => {
    if (opts.onEvent === undefined || !isTenantError(err)) return;
    opts.onEvent({
      type: 'error',
      stage: 'resolve',
      source,
      code: err.code,
      httpStatus: err.status,
      reason: err.message,
    });
  };

  const interpret = async (raw: unknown): Promise<Outcome<TData, K>> => {
    try {
      if (!isRecord(raw)) throw invalidRecordError('Tenant resolver must return a result object');
      const status = raw.status;
      if (status === 'not_found') return NOT_FOUND;
      if (status === 'denied') {
        const denial = readDenial(raw);
        if (denial === undefined) throw invalidRecordError('Tenant resolver returned an invalid denial');
        return { status: 'denied', ...denial };
      }
      if (status !== 'ok') throw invalidRecordError('Tenant resolver returned an unknown status');
      const { tenantId, path: rawPath, data, region, cell, version } = raw;
      if (!isId(tenantId)) throw invalidRecordError('Tenant record has an invalid tenantId');
      const path = readPath<K>(rawPath);
      if (path === undefined) throw invalidRecordError('Tenant record has an invalid path');
      if (region !== undefined && !isRegionOrCell(region)) {
        throw invalidRecordError('Tenant record has an invalid region');
      }
      if (cell !== undefined && !isRegionOrCell(cell)) {
        throw invalidRecordError('Tenant record has an invalid cell');
      }
      if (version !== undefined && !isVersion(version)) {
        throw invalidRecordError('Tenant record has an invalid version');
      }
      const meta = {
        ...(region === undefined ? {} : { region }),
        ...(cell === undefined ? {} : { cell }),
        ...(version === undefined ? {} : { version }),
      };
      const envelope =
        opts.l2 === undefined ? undefined : createRawEnvelope<K>(tenantId, path, data, meta);
      const checked = opts.validateData === undefined ? data : await opts.validateData(data);
      const tenant = buildTenant<TData, K>(tenantId, path, checked, opts.owner, meta);
      return envelope === undefined ? { status: 'ok', tenant } : { status: 'ok', tenant, envelope };
    } catch (cause) {
      throw isTenantError(cause) ? cause : invalidRecordError('Tenant record could not be read', cause);
    }
  };

  const start = (
    key: string,
    ref: TenantRef,
    bypassCache: boolean,
    writeL2: boolean,
    extra: {
      readonly path?: readonly ScopeNode<K>[];
      readonly minVersion?: number;
      readonly actorId?: string;
    }
  ): LookupEntry<TData, K> => {
    if (active >= opts.maxInFlight) throw overloadedError(opts.maxInFlight);
    active++;
    const started = generation;
    const controller = new AbortController();
    let rejectEntry: (err: TenantError) => void = ignore;
    let resolveEntry: (value: Outcome<TData, K>) => void = ignore;

    const cleanup = (): void => {
      clearTimeout(timer);
      if (inFlight.get(key) === entry) inFlight.delete(key);
    };

    const promise = new Promise<Outcome<TData, K>>((resolve, reject) => {
      resolveEntry = resolve;
      rejectEntry = reject;
    });

    const entry: LookupEntry<TData, K> = {
      promise,
      controller,
      waiters: 0,
      settled: false,
      abandoned: false,
      abortNow(err: TenantError) {
        if (entry.abandoned || entry.settled) return;
        entry.abandoned = true;
        cleanup();
        rejectEntry(err);
        controller.abort(err);
        emitStaleAbandoned(ref.source);
      },
    };

    const timer = setTimeout(() => {
      entry.abortNow(resolverTimeoutError(opts.timeoutMs));
    }, opts.timeoutMs);

    const input: TenantLookupInput<string, K> = {
      source: ref.source,
      value: ref.value,
      ...(extra.path === undefined ? {} : { path: extra.path }),
      ...(extra.minVersion === undefined ? {} : { minVersion: extra.minVersion }),
      ...(extra.actorId === undefined ? {} : { actorId: extra.actorId }),
      signal: controller.signal,
    };

    const isAbandoned = (): boolean => entry.abandoned;

    const run = async (): Promise<void> => {
      let attemptStart = started;
      for (let attempt = 0; attempt < 3; attempt++) {
        let raw: unknown;
        try {
          raw = await opts.resolve(input);
        } catch (cause) {
          throw resolverFailedError(cause);
        }
        const outcome = await interpret(raw);
        if (isAbandoned()) return;
        if (attemptStart !== generation) {
          attemptStart = generation;
          continue;
        }
        opts.memory?.set(key, outcome);
        if (opts.l2 !== undefined && outcome.status === 'ok' && outcome.envelope !== undefined && writeL2) {
          const writePromise = opts.l2.set(key, outcome.tenant.tenantId, outcome.envelope, (err) => {
            emitStoreError(ref.source, err);
          });
          const pending: PendingWrite = {
            tenantId: outcome.tenant.tenantId,
            writeGen: attemptStart,
            done: writePromise.then(ignore, ignore),
          };
          pendingWrites.add(pending);
          try {
            await writePromise;
          } finally {
            pendingWrites.delete(pending);
          }
          if (attemptStart !== generation) {
            attemptStart = generation;
            continue;
          }
        }
        if (!isAbandoned()) {
          entry.settled = true;
          cleanup();
          resolveEntry(outcome);
        }
        return;
      }
      throw resolverFailedError(new Error('Tenant lookup repeatedly invalidated while in flight'));
    };

    run()
      .catch((err: unknown) => {
        if (!isAbandoned()) {
          entry.settled = true;
          cleanup();
          rejectEntry(isTenantError(err) ? err : resolverFailedError(err));
        }
      })
      .finally(() => {
        active--;
      });

    promise.catch(ignore);
    if (opts.coalesce && !bypassCache) inFlight.set(key, entry);
    return entry;
  };

  return {
    generation: () => generation,
    bumpGeneration() {
      generation++;
    },
    clearInFlight() {
      inFlight.clear();
      scopeInFlight.clear();
    },
    clearInFlightKey(key) {
      inFlight.delete(key);
    },
    drainWrites(tenantId, beforeGeneration) {
      let waiting: Promise<void>[] | undefined;
      for (const write of pendingWrites) {
        if (write.writeGen < beforeGeneration && (tenantId === undefined || write.tenantId === tenantId)) {
          waiting ??= [];
          waiting.push(write.done);
        }
      }
      if (waiting === undefined) return undefined;
      return Promise.all(waiting).then(ignore);
    },
    async lookup(ref, key, signal, extra = {}) {
      const bypassCache = extra.bypassCache === true;
      const writeL2 = extra.writeL2 ?? !bypassCache;
      throwIfAborted(signal);

      if (!bypassCache && opts.memory !== undefined) {
        const l1Hit = opts.memory.getSync(key);
        if (l1Hit !== undefined) {
          return { outcome: l1Hit, cacheTier: 'l1' };
        }
      }

      if (!bypassCache && opts.l2 !== undefined) {
        const before = generation;
        const l2Hit = await opts.l2.get(
          key,
          opts.owner,
          opts.validateData,
          (err) => {
            emitStoreError(ref.source, err);
          },
          signal
        );
        if (before === generation && l2Hit !== undefined) {
          opts.memory?.set(key, l2Hit);
          return { outcome: l2Hit, cacheTier: 'l2' };
        }
      }

      throwIfAborted(signal);
      const canCoalesce = opts.coalesce && !bypassCache;
      const entry = (canCoalesce ? inFlight.get(key) : undefined) ?? start(key, ref, bypassCache, writeL2, extra);
      entry.waiters++;
      let left = false;
      const hasLeft = (): boolean => left;
      const onLeave = (err: TenantError): void => {
        if (left) return;
        left = true;
        entry.waiters--;
        if (entry.waiters <= 0 && !entry.settled && !entry.abandoned) {
          entry.abortNow(err);
        }
      };
      try {
        const outcome = await waitFor(entry.promise, signal, onLeave);
        return { outcome, cacheTier: 'origin' };
      } finally {
        if (!hasLeft()) {
          left = true;
          entry.waiters--;
        }
      }
    },
    async lookupScope(scopeKey, fn, signal, bypassCache) {
      throwIfAborted(signal);
      const canCoalesce = opts.coalesce && !bypassCache;
      let entry = canCoalesce ? scopeInFlight.get(scopeKey) : undefined;
      if (entry === undefined) {
        if (active >= opts.maxInFlight) throw overloadedError(opts.maxInFlight);
        active++;
        const started = generation;
        const controller = new AbortController();
        let rejectEntry: (err: TenantError) => void = ignore;
        let resolveEntry: (value: { readonly outcome: ScopeOutcome<K>; readonly stale: boolean }) => void = ignore;

        const cleanup = (): void => {
          clearTimeout(timer);
          if (scopeInFlight.get(scopeKey) === current) scopeInFlight.delete(scopeKey);
        };

        const promise = new Promise<{ readonly outcome: ScopeOutcome<K>; readonly stale: boolean }>(
          (resolve, reject) => {
            resolveEntry = resolve;
            rejectEntry = reject;
          }
        );

        const current: ScopeEntry<K> = {
          promise,
          controller,
          waiters: 0,
          settled: false,
          abandoned: false,
          abortNow(err: TenantError) {
            if (current.abandoned || current.settled) return;
            current.abandoned = true;
            cleanup();
            rejectEntry(err);
            controller.abort(err);
            emitStaleAbandoned('narrow');
          },
        };

        const timer = setTimeout(() => {
          current.abortNow(resolverTimeoutError(opts.timeoutMs));
        }, opts.timeoutMs);

        promise.catch(ignore);
        if (canCoalesce) scopeInFlight.set(scopeKey, current);

        Promise.resolve()
          .then(() => fn(controller.signal))
          .then(
            (outcome) => {
              if (!current.abandoned) {
                current.settled = true;
                cleanup();
                resolveEntry({ outcome, stale: started !== generation });
              }
            },
            (err: unknown) => {
              if (!current.abandoned) {
                current.settled = true;
                cleanup();
                rejectEntry(isTenantError(err) ? err : resolverFailedError(err));
              }
            }
          )
          .finally(() => {
            active--;
          });

        entry = current;
      }

      entry.waiters++;
      let left = false;
      const hasLeft = (): boolean => left;
      const onLeave = (err: TenantError): void => {
        if (left) return;
        left = true;
        entry.waiters--;
        if (entry.waiters <= 0 && !entry.settled && !entry.abandoned) {
          entry.abortNow(err);
        }
      };
      try {
        return await waitFor(entry.promise, signal, onLeave);
      } finally {
        if (!hasLeft()) {
          left = true;
          entry.waiters--;
        }
      }
    },
  };
}
