import type { ScopeNode, Tenant } from '@nextrush/types';
import { buildTenant, type TenantOwner } from './context.js';
import { abortedError, cacheFailedError, configError } from './errors.js';
import { isId, isRecord, isRegionOrCell, isSource, isVersion, readCount, readPath } from './isolation.js';
import { assertStrictJson } from './json-freeze.js';
import type { StoreErrorPolicy, TenantCacheConfig, TenantCacheStoreOptions, TenantStore } from './types.js';

export interface Denial {
  readonly code: string;
  readonly httpStatus: number;
  readonly message: string | undefined;
}

export interface RawEnvelope {
  readonly v: 1;
  readonly tenantId: string;
  readonly path: readonly ScopeNode[];
  readonly rawData: unknown;
  readonly region?: string;
  readonly cell?: string;
  readonly version?: number;
}

export type Outcome<TData, K extends string = string> =
  | { readonly status: 'ok'; readonly tenant: Tenant<TData, K>; readonly envelope?: RawEnvelope }
  | { readonly status: 'not_found' }
  | ({ readonly status: 'denied' } & Denial);

const DEFAULT_MAX_ENTRIES = 1_000;
const DEFAULT_MAX_SCOPE_ENTRIES = 2_000;
const DEFAULT_STORE_TTL_MS = 60_000;
const DEFAULT_STORE_TIMEOUT_MS = 2_000;
const DEFAULT_MAX_RECORD_BYTES = 65_536;
const ENCODER = new TextEncoder();

function ignore(): undefined {
  return undefined;
}

function finiteNow(clock: () => number): number | undefined {
  const ts = clock();
  return typeof ts === 'number' && Number.isFinite(ts) ? ts : undefined;
}

function exceedsByteLimit(value: string, maxBytes: number): boolean {
  if (value.length > maxBytes) return true;
  if (value.length * 3 <= maxBytes) return false;
  return ENCODER.encode(value).byteLength > maxBytes;
}

function raceDeadline<T>(
  workPromise: PromiseLike<T>,
  timeoutMs: number,
  signal: AbortSignal | undefined
): Promise<T> {
  const work = Promise.resolve(workPromise);
  work.catch(ignore);
  if (signal?.aborted === true) {
    return Promise.reject(abortedError(signal.reason));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = (): void => {
      finish(() => {
        reject(abortedError(signal?.reason));
      });
    };
    const timer = setTimeout(() => {
      finish(() => {
        reject(cacheFailedError(`Tenant cache store timed out after ${String(timeoutMs)}ms`));
      });
    }, timeoutMs);
    const handle = timer as { unref?: () => void };
    if (typeof handle.unref === 'function') handle.unref();
    signal?.addEventListener('abort', onAbort, { once: true });
    work.then(
      (val) => {
        finish(() => {
          resolve(val);
        });
      },
      (err: unknown) => {
        finish(() => {
          reject(err instanceof Error ? err : cacheFailedError(err));
        });
      }
    );
  });
}

interface Entry<T> {
  readonly value: T;
  readonly tenantId: string | undefined;
  readonly expiresAt: number;
}

function readTtl(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw configError(`${label} must be a positive finite number.`);
  }
  return value;
}

function addTenantIndex(index: Map<string, Set<string>>, tenantId: string, key: string): void {
  let keys = index.get(tenantId);
  if (keys === undefined) {
    keys = new Set<string>();
    index.set(tenantId, keys);
  }
  keys.add(key);
}

function removeTenantIndex(index: Map<string, Set<string>>, tenantId: string | undefined, key: string): void {
  if (tenantId === undefined) return;
  const keys = index.get(tenantId);
  if (keys === undefined) return;
  keys.delete(key);
  if (keys.size === 0) index.delete(tenantId);
}

function setIndexedLru<T>(
  map: Map<string, Entry<T>>,
  index: Map<string, Set<string>> | undefined,
  key: string,
  entry: Entry<T>,
  maxEntries: number
): void {
  const existing = map.get(key);
  if (existing !== undefined) {
    map.delete(key);
    if (index !== undefined) removeTenantIndex(index, existing.tenantId, key);
  }
  map.set(key, entry);
  if (index !== undefined && entry.tenantId !== undefined) addTenantIndex(index, entry.tenantId, key);
  while (map.size > maxEntries) {
    const oldest = map.entries().next();
    if (oldest.done === true) break;
    const [oldKey, oldEntry] = oldest.value;
    map.delete(oldKey);
    if (index !== undefined) removeTenantIndex(index, oldEntry.tenantId, oldKey);
  }
}

export interface MemoryCache<TData, K extends string = string> {
  readonly ttlMs: number;
  readonly negativeTtlMs?: number;
  readonly maxEntries: number;
  readonly maxScopeEntries: number;
  getSync(key: string): Outcome<TData, K> | undefined;
  set(key: string, outcome: Outcome<TData, K>): void;
  invalidateLocal(tenantId: string | undefined): void;
  invalidateKey(key: string): void;
  getScopeSync(key: string): readonly ScopeNode<K>[] | undefined;
  setScope(key: string, tenantId: string, path: readonly ScopeNode<K>[]): void;
  onInvalidate: TenantCacheConfig['onInvalidate'];
}

export function createMemoryCache<TData, K extends string = string>(
  config: TenantCacheConfig | undefined
): MemoryCache<TData, K> | undefined {
  if (config === undefined) return undefined;
  if (!isRecord(config)) throw configError('cache() config must be an object.');
  const ttlMs = readTtl(config.ttlMs, 'cache.ttlMs');
  const negativeTtlMs =
    config.negativeTtlMs === undefined ? undefined : readTtl(config.negativeTtlMs, 'cache.negativeTtlMs');
  const maxEntries = readCount(config.maxEntries, 'cache.maxEntries', DEFAULT_MAX_ENTRIES);
  const maxScopeEntries = readCount(
    config.maxScopeEntries,
    'cache.maxScopeEntries',
    DEFAULT_MAX_SCOPE_ENTRIES
  );
  const clock = config.clock ?? Date.now;
  if (typeof clock !== 'function') throw configError('cache.clock must be a function.');
  if (config.onInvalidate !== undefined && typeof config.onInvalidate !== 'function') {
    throw configError('cache.onInvalidate must be a function.');
  }
  const now = clock;

  const positive = new Map<string, Entry<Outcome<TData, K>>>();
  const byTenantId = new Map<string, Set<string>>();
  const negative = new Map<string, Entry<Outcome<TData, K>>>();
  const scopes = new Map<string, Entry<readonly ScopeNode<K>[]>>();
  const scopesByTenantId = new Map<string, Set<string>>();

  const read = (
    map: Map<string, Entry<Outcome<TData, K>>>,
    index: Map<string, Set<string>> | undefined,
    key: string
  ): Outcome<TData, K> | undefined => {
    const entry = map.get(key);
    if (entry === undefined) return undefined;
    const ts = finiteNow(now);
    if (ts === undefined || ts >= entry.expiresAt) {
      map.delete(key);
      if (index !== undefined) removeTenantIndex(index, entry.tenantId, key);
      return undefined;
    }
    map.delete(key);
    map.set(key, entry);
    return entry.value;
  };

  return {
    ttlMs,
    ...(negativeTtlMs === undefined ? {} : { negativeTtlMs }),
    maxEntries,
    maxScopeEntries,
    onInvalidate: config.onInvalidate,
    getSync(key) {
      return read(positive, byTenantId, key) ?? read(negative, undefined, key);
    },
    set(key, outcome) {
      const ts = finiteNow(now);
      if (ts === undefined) return;
      if (outcome.status === 'ok') {
        negative.delete(key);
        setIndexedLru(
          positive,
          byTenantId,
          key,
          { value: outcome, tenantId: outcome.tenant.tenantId, expiresAt: ts + ttlMs },
          maxEntries
        );
      } else if (negativeTtlMs !== undefined) {
        const prev = positive.get(key);
        if (prev !== undefined) {
          positive.delete(key);
          removeTenantIndex(byTenantId, prev.tenantId, key);
        }
        setIndexedLru(
          negative,
          undefined,
          key,
          { value: outcome, tenantId: undefined, expiresAt: ts + negativeTtlMs },
          maxEntries
        );
      }
    },
    getScopeSync(key) {
      const entry = scopes.get(key);
      if (entry === undefined) return undefined;
      const ts = finiteNow(now);
      if (ts === undefined || ts >= entry.expiresAt) {
        scopes.delete(key);
        removeTenantIndex(scopesByTenantId, entry.tenantId, key);
        return undefined;
      }
      scopes.delete(key);
      scopes.set(key, entry);
      return entry.value;
    },
    setScope(key, tenantId, path) {
      const ts = finiteNow(now);
      if (ts === undefined) return;
      setIndexedLru(
        scopes,
        scopesByTenantId,
        key,
        { value: path, tenantId, expiresAt: ts + ttlMs },
        maxScopeEntries
      );
    },
    invalidateKey(key) {
      const prev = positive.get(key);
      if (prev !== undefined) {
        positive.delete(key);
        removeTenantIndex(byTenantId, prev.tenantId, key);
      }
      negative.delete(key);
    },
    invalidateLocal(tenantId) {
      if (tenantId === undefined) {
        positive.clear();
        byTenantId.clear();
        negative.clear();
        scopes.clear();
        scopesByTenantId.clear();
        return;
      }
      const keys = byTenantId.get(tenantId);
      if (keys !== undefined) {
        for (const key of keys) positive.delete(key);
        byTenantId.delete(tenantId);
      }
      const scopeKeys = scopesByTenantId.get(tenantId);
      if (scopeKeys !== undefined) {
        for (const key of scopeKeys) scopes.delete(key);
        scopesByTenantId.delete(tenantId);
      }
    },
  };
}

function keyPrefix(namespace: unknown): string {
  if (!isSource(namespace)) {
    throw configError('TenantStore.namespace must be a valid identifier.', 'Use a versioned name such as "erp-v1".');
  }
  return `${namespace.replaceAll(':', '%3A')}:`;
}

export function createRawEnvelope<K extends string = string>(
  tenantId: string,
  path: readonly ScopeNode<K>[],
  rawData: unknown,
  meta?: { readonly region?: string; readonly cell?: string; readonly version?: number }
): RawEnvelope {
  assertStrictJson(rawData);
  return {
    v: 1,
    tenantId,
    path,
    rawData,
    ...(meta?.region === undefined ? {} : { region: meta.region }),
    ...(meta?.cell === undefined ? {} : { cell: meta.cell }),
    ...(meta?.version === undefined ? {} : { version: meta.version }),
  };
}

export function parseRawEnvelope(raw: string): RawEnvelope | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || parsed.v !== 1) return undefined;
  if (!isId(parsed.tenantId)) return undefined;
  const path = readPath(parsed.path);
  if (path === undefined) return undefined;
  if (parsed.region !== undefined && !isRegionOrCell(parsed.region)) return undefined;
  if (parsed.cell !== undefined && !isRegionOrCell(parsed.cell)) return undefined;
  if (parsed.version !== undefined && !isVersion(parsed.version)) return undefined;
  return {
    v: 1,
    tenantId: parsed.tenantId,
    path,
    rawData: parsed.rawData,
    ...(parsed.region === undefined ? {} : { region: parsed.region }),
    ...(parsed.cell === undefined ? {} : { cell: parsed.cell }),
    ...(parsed.version === undefined ? {} : { version: parsed.version }),
  };
}

export interface L2StoreCoordinator<TData, K extends string = string> {
  readonly namespace: string;
  readonly keyPrefix: string;
  readonly ttlMs: number;
  readonly maxRecordBytes: number;
  readonly onStoreError: StoreErrorPolicy;
  readonly onInvalidate: TenantCacheStoreOptions['onInvalidate'];
  get(
    key: string,
    owner: TenantOwner,
    validateData: ((data: unknown) => Promise<unknown>) | undefined,
    onError: (err: unknown) => void,
    signal?: AbortSignal
  ): Promise<Outcome<TData, K> | undefined>;
  set(key: string, tenantId: string, envelope: RawEnvelope, onError: (err: unknown) => void): Promise<void>;
  invalidate(tenantId: string | undefined): Promise<void>;
}

export function createL2Coordinator<TData, K extends string = string>(
  store: TenantStore | undefined,
  options: TenantCacheStoreOptions | undefined,
  defaultTtlMs: number | undefined,
  timeoutMs: number = DEFAULT_STORE_TIMEOUT_MS
): L2StoreCoordinator<TData, K> | undefined {
  if (store === undefined) return undefined;
  if (!isRecord(store)) throw configError('cacheStore() requires a TenantStore object.');
  if (typeof store.get !== 'function' || typeof store.set !== 'function' || typeof store.invalidate !== 'function') {
    throw configError('TenantStore must implement get(), set(), and invalidate().');
  }
  const prefix = keyPrefix(store.namespace);
  const onStoreError = options?.onStoreError ?? 'bypass-to-resolve';
  const validPolicy: string = onStoreError;
  if (validPolicy !== 'bypass-to-resolve' && validPolicy !== 'fail-closed') {
    throw configError('onStoreError must be "bypass-to-resolve" or "fail-closed".');
  }
  const ttlMs =
    options?.ttlMs === undefined ? (defaultTtlMs ?? DEFAULT_STORE_TTL_MS) : readTtl(options.ttlMs, 'cacheStore.ttlMs');
  const maxRecordBytes = readCount(options?.maxRecordBytes, 'cacheStore.maxRecordBytes', DEFAULT_MAX_RECORD_BYTES);
  if (options?.onInvalidate !== undefined && typeof options.onInvalidate !== 'function') {
    throw configError('cacheStore.onInvalidate must be a function.');
  }

  return {
    namespace: store.namespace,
    keyPrefix: prefix,
    ttlMs,
    maxRecordBytes,
    onStoreError,
    onInvalidate: options?.onInvalidate,
    async get(key, owner, validateData, onError, signal) {
      let serialized: string | undefined;
      try {
        serialized = await raceDeadline(store.get(prefix + key), timeoutMs, signal);
      } catch (cause) {
        if (signal?.aborted === true) throw abortedError(signal.reason);
        const err = cacheFailedError(cause);
        onError(err);
        if (onStoreError === 'fail-closed') throw err;
        return undefined;
      }
      if (typeof serialized !== 'string') return undefined;
      if (exceedsByteLimit(serialized, maxRecordBytes)) {
        const err = cacheFailedError(
          new Error(`Tenant cache record exceeds maxRecordBytes (${String(maxRecordBytes)})`)
        );
        onError(err);
        if (onStoreError === 'fail-closed') throw err;
        return undefined;
      }
      const envelope = parseRawEnvelope(serialized);
      if (envelope === undefined) return undefined;
      try {
        const checked = validateData === undefined ? envelope.rawData : await validateData(envelope.rawData);
        const tenant = buildTenant<TData, K>(envelope.tenantId, envelope.path, checked, owner, {
          ...(envelope.region === undefined ? {} : { region: envelope.region }),
          ...(envelope.cell === undefined ? {} : { cell: envelope.cell }),
          ...(envelope.version === undefined ? {} : { version: envelope.version }),
        });
        return { status: 'ok', tenant, envelope };
      } catch {
        return undefined;
      }
    },
    async set(key, tenantId, envelope, onError) {
      let payload: string;
      try {
        payload = JSON.stringify(envelope);
      } catch {
        return;
      }
      if (exceedsByteLimit(payload, maxRecordBytes)) {
        const err = cacheFailedError(
          new Error(`Tenant cache record exceeds maxRecordBytes (${String(maxRecordBytes)})`)
        );
        onError(err);
        if (onStoreError === 'fail-closed') throw err;
        return;
      }
      try {
        await raceDeadline(store.set(prefix + key, payload, { ttlMs, tenantId }), timeoutMs, undefined);
      } catch (cause) {
        const err = cacheFailedError(cause);
        onError(err);
        if (onStoreError === 'fail-closed') throw err;
      }
    },
    async invalidate(tenantId) {
      try {
        await store.invalidate({ namespace: store.namespace, ...(tenantId === undefined ? {} : { tenantId }) });
      } catch (cause) {
        throw cacheFailedError(cause);
      }
    },
  };
}
