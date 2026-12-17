import type { Token } from '@nextrush/di';
import { ClsContextNotActiveError, ClsError, ClsUnsupportedRuntimeError } from './errors.js';

export interface AsyncStorageLike<TStore = never> {
  getStore(): unknown;
  run<R>(store: TStore, callback: () => R): R;
}

export interface ClsView<T extends Record<string, unknown> = Record<string, unknown>> {
  get<K extends keyof T>(key: K): T[K] | undefined;
  getOrThrow<K extends keyof T>(key: K): NonNullable<T[K]>;
  set<K extends keyof T>(key: K, value: T[K]): void;
  has(key: keyof T): boolean;
  all(): Readonly<Partial<T>> | undefined;
}

export interface ClsAccessor<V> {
  get(): V | undefined;
  getOrThrow(): NonNullable<V>;
  set(value: V): void;
  has(): boolean;
}

export interface ClsStore<T extends Record<string, unknown> = Record<string, unknown>>
  extends ClsView<T> {
  run<R>(initial: Partial<T>, fn: () => R): R;
  isActive(): boolean;
  accessor<K extends keyof T>(key: K): ClsAccessor<T[K]>;
  current(): ClsView<T> | undefined;
}

export interface CreateClsStoreOptions<T extends Record<string, unknown>> {
  readonly storage?: AsyncStorageLike | AsyncStorageLike<unknown> | null;
  readonly keys?: readonly (keyof T)[];
}

export interface ClsMiddlewareOptions<TCtx = unknown> {
  readonly skip?: (ctx: TCtx) => boolean;
}

export type ClsMiddleware<TCtx = unknown> = (ctx: TCtx, next: () => unknown) => unknown;

export interface ClsMiddlewareFactory {
  <T extends Record<string, unknown> = Record<string, unknown>, TCtx = unknown>(
    store: ClsStore<T>,
    setup?: (ctx: TCtx) => Partial<T>,
    options?: ClsMiddlewareOptions<TCtx>,
  ): ClsMiddleware<TCtx>;
  slotted<T extends Record<string, unknown> = Record<string, unknown>, TCtx = unknown>(
    store: ClsStore<T>,
    setup: (ctx: TCtx, scope: Pick<ClsView<T>, 'set'>) => void,
    options?: ClsMiddlewareOptions<TCtx>,
  ): ClsMiddleware<TCtx>;
}

interface InternalStoreOps {
  runEmpty<R>(fn: () => R): R;
  runDirect<R>(initial: object, fn: () => R): R;
  runWithWriter<TCtx, R>(
    fill: (ctx: TCtx, scope: { set(key: PropertyKey, value: unknown): void }) => void,
    ctx: TCtx,
    fn: () => R,
  ): R;
}

type NullRecord = Record<PropertyKey, unknown>;

const ClsNullRecord = function ClsNullRecord(this: NullRecord): NullRecord {
  return this;
} as unknown as {
  new (): NullRecord;
};
Object.setPrototypeOf(ClsNullRecord.prototype, null);
delete (ClsNullRecord.prototype as { constructor?: unknown }).constructor;

const PREFER_OBJECT_ASSIGN = typeof (globalThis as { Bun?: unknown }).Bun === 'undefined';
const UNSET = Symbol('@nextrush/cls/UNSET');
const CLASS_DECORATOR_FACTORY_SYM = Symbol.for('@nextrush/class/createParamDecorator');

const internalOps = new WeakMap<object, InternalStoreOps>();

function isEnumerableOwnSymbol(obj: object, sym: symbol): boolean {
  return Object.prototype.propertyIsEnumerable.call(obj, sym);
}

function cloneIntoNullRecord(initial: NullRecord): NullRecord {
  const rec = new ClsNullRecord();
  if (PREFER_OBJECT_ASSIGN) {
    return Object.assign(rec, initial);
  }
  for (const k of Object.keys(initial)) {
    rec[k] = initial[k];
  }
  const syms = Object.getOwnPropertySymbols(initial);
  if (syms.length > 0) {
    for (const s of syms) {
      if (isEnumerableOwnSymbol(initial, s)) {
        rec[s] = initial[s];
      }
    }
  }
  return rec;
}

function assignSnapshot(out: NullRecord, key: PropertyKey, value: unknown): void {
  if (key === '__proto__') {
    Object.defineProperty(out, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    return;
  }
  out[key] = value;
}

function copyNullRecordToSnapshot(rec: NullRecord, out: NullRecord): void {
  for (const k of Object.keys(rec)) {
    assignSnapshot(out, k, rec[k]);
  }
  const syms = Object.getOwnPropertySymbols(rec);
  if (syms.length > 0) {
    for (const s of syms) {
      if (isEnumerableOwnSymbol(rec, s)) {
        out[s] = rec[s];
      }
    }
  }
}

function missingKeyError(key: PropertyKey): ClsError {
  return new ClsError(
    `CLS key "${String(key)}" is not set in the current request context. Pass it in clsMiddleware(store, setup) or call store.set("${String(key)}", value) first.`,
    'CLS_KEY_NOT_FOUND',
  );
}

function inactiveError(op: 'getOrThrow' | 'set'): ClsContextNotActiveError {
  return new ClsContextNotActiveError(op);
}

function resolveStorage<TStore>(
  storageOption: AsyncStorageLike | AsyncStorageLike<unknown> | null | undefined,
  defaultCtor?: new <S>() => AsyncStorageLike<S>,
): AsyncStorageLike<TStore> {
  if (storageOption !== undefined) {
    if (
      storageOption === null ||
      typeof storageOption.run !== 'function' ||
      typeof storageOption.getStore !== 'function'
    ) {
      throw new ClsUnsupportedRuntimeError();
    }
    return storageOption;
  }
  if (typeof defaultCtor !== 'function') {
    throw new ClsUnsupportedRuntimeError();
  }
  return new defaultCtor<TStore>();
}

function createDynamicStore<T extends Record<string, unknown>>(
  als: AsyncStorageLike<NullRecord>,
): ClsStore<T> {
  class DynamicView implements ClsView<T> {
    readonly _rec: NullRecord;
    constructor(rec: NullRecord) {
      this._rec = rec;
    }
    get<K extends keyof T>(key: K): T[K] | undefined {
      return Object.hasOwn(this._rec, key) ? (this._rec[key as PropertyKey] as T[K]) : undefined;
    }
    getOrThrow<K extends keyof T>(key: K): NonNullable<T[K]> {
      const val = Object.hasOwn(this._rec, key) ? this._rec[key as PropertyKey] : undefined;
      if (val === undefined || val === null) {
        throw missingKeyError(key);
      }
      return val as NonNullable<T[K]>;
    }
    set<K extends keyof T>(key: K, value: T[K]): void {
      this._rec[key as PropertyKey] = value;
    }
    has(key: keyof T): boolean {
      return Object.hasOwn(this._rec, key);
    }
    all(): Readonly<Partial<T>> {
      const out: NullRecord = {};
      copyNullRecordToSnapshot(this._rec, out);
      return out as Partial<T>;
    }
  }

  const store = Object.freeze<ClsStore<T>>({
    run<R>(initial: Partial<T>, fn: () => R): R {
      return als.run(cloneIntoNullRecord(initial as NullRecord), fn);
    },
    get<K extends keyof T>(key: K): T[K] | undefined {
      const rec = als.getStore() as NullRecord | undefined;
      return rec !== undefined && Object.hasOwn(rec, key)
        ? (rec[key as PropertyKey] as T[K])
        : undefined;
    },
    getOrThrow<K extends keyof T>(key: K): NonNullable<T[K]> {
      const rec = als.getStore() as NullRecord | undefined;
      if (rec === undefined) {
        throw inactiveError('getOrThrow');
      }
      const val = Object.hasOwn(rec, key) ? rec[key as PropertyKey] : undefined;
      if (val === undefined || val === null) {
        throw missingKeyError(key);
      }
      return val as NonNullable<T[K]>;
    },
    set<K extends keyof T>(key: K, value: T[K]): void {
      const rec = als.getStore() as NullRecord | undefined;
      if (rec === undefined) {
        throw inactiveError('set');
      }
      rec[key as PropertyKey] = value;
    },
    has(key: keyof T): boolean {
      const rec = als.getStore() as NullRecord | undefined;
      return rec !== undefined && Object.hasOwn(rec, key);
    },
    all(): Readonly<Partial<T>> | undefined {
      const rec = als.getStore() as NullRecord | undefined;
      if (rec === undefined) {
        return undefined;
      }
      const out: NullRecord = {};
      copyNullRecordToSnapshot(rec, out);
      return out as Partial<T>;
    },
    isActive(): boolean {
      return als.getStore() !== undefined;
    },
    accessor<K extends keyof T>(key: K): ClsAccessor<T[K]> {
      return Object.freeze<ClsAccessor<T[K]>>({
        get(): T[K] | undefined {
          const rec = als.getStore() as NullRecord | undefined;
          return rec !== undefined && Object.hasOwn(rec, key) ? (rec[key] as T[K]) : undefined;
        },
        getOrThrow(): NonNullable<T[K]> {
          const rec = als.getStore() as NullRecord | undefined;
          if (rec === undefined) {
            throw inactiveError('getOrThrow');
          }
          const val = Object.hasOwn(rec, key) ? rec[key] : undefined;
          if (val === undefined || val === null) {
            throw missingKeyError(key);
          }
          return val as NonNullable<T[K]>;
        },
        set(value: T[K]): void {
          const rec = als.getStore() as NullRecord | undefined;
          if (rec === undefined) {
            throw inactiveError('set');
          }
          rec[key] = value;
        },
        has(): boolean {
          const rec = als.getStore() as NullRecord | undefined;
          return rec !== undefined && Object.hasOwn(rec, key);
        },
      });
    },
    current(): ClsView<T> | undefined {
      const rec = als.getStore() as NullRecord | undefined;
      return rec !== undefined ? new DynamicView(rec) : undefined;
    },
  });

  class DynamicScope {
    readonly _rec: NullRecord;
    constructor(rec: NullRecord) {
      this._rec = rec;
    }
    set<K extends keyof T>(key: K, value: T[K]): void {
      this._rec[key as PropertyKey] = value;
    }
  }

  internalOps.set(store, {
    runEmpty<R>(fn: () => R): R {
      return als.run(new ClsNullRecord(), fn);
    },
    runDirect<R>(initial: object, fn: () => R): R {
      return als.run(cloneIntoNullRecord(initial as NullRecord), fn);
    },
    runWithWriter<TCtx, R>(
      fill: (ctx: TCtx, scope: { set(key: PropertyKey, value: unknown): void }) => void,
      ctx: TCtx,
      fn: () => R,
    ): R {
      const rec = new ClsNullRecord();
      fill(ctx, new DynamicScope(rec));
      return als.run(rec, fn);
    },
  });

  return store;
}

function createSlottedStore<T extends Record<string, unknown>>(
  als: AsyncStorageLike<unknown[]>,
  declaredKeys: readonly (keyof T)[],
): ClsStore<T> {
  const keyToSlot = new Map<PropertyKey, number>();
  const uniqueKeys: PropertyKey[] = [];
  for (const key of declaredKeys) {
    if (!keyToSlot.has(key)) {
      keyToSlot.set(key, uniqueKeys.length);
      uniqueKeys.push(key);
    }
  }
  const slotCount = uniqueKeys.length;
  const emptySlotsTemplate = new Array<unknown>(slotCount + 1).fill(UNSET);
  emptySlotsTemplate[slotCount] = undefined;

  const allocEmptySlots: () => unknown[] =
    slotCount === 1
      ? () => [UNSET, undefined]
      : slotCount === 2
        ? () => [UNSET, UNSET, undefined]
        : slotCount === 3
          ? () => [UNSET, UNSET, UNSET, undefined]
          : slotCount === 4
            ? () => [UNSET, UNSET, UNSET, UNSET, undefined]
            : () => emptySlotsTemplate.slice();

  const k0 = uniqueKeys[0];
  const k1 = uniqueKeys[1];
  const k2 = uniqueKeys[2];
  const k3 = uniqueKeys[3];
  const findSlot: (key: PropertyKey) => number =
    slotCount === 1
      ? (key) => (key === k0 ? 0 : -1)
      : slotCount === 2
        ? (key) => (key === k0 ? 0 : key === k1 ? 1 : -1)
        : slotCount === 3
          ? (key) => (key === k0 ? 0 : key === k1 ? 1 : key === k2 ? 2 : -1)
          : slotCount === 4
            ? (key) => (key === k0 ? 0 : key === k1 ? 1 : key === k2 ? 2 : key === k3 ? 3 : -1)
            : (key) => keyToSlot.get(key) ?? -1;

  const assignInitialEntry = (
    slots: unknown[],
    key: PropertyKey,
    value: unknown,
  ): void => {
    const idx = findSlot(key);
    if (idx !== -1) {
      slots[idx] = value;
      return;
    }
    let overflow = slots[slotCount] as NullRecord | undefined;
    if (overflow === undefined) {
      overflow = new ClsNullRecord();
      slots[slotCount] = overflow;
    }
    overflow[key] = value;
  };

  const buildSlotsFromInitial = (initial: NullRecord): unknown[] => {
    if (slotCount === 1 && typeof k0 === 'string' && k0 !== '__proto__') {
      const ownKeys = Object.keys(initial);
      const ownSyms = Object.getOwnPropertySymbols(initial);
      if (ownSyms.length === 0) {
        if (ownKeys.length === 0) {
          return [UNSET, undefined];
        }
        if (ownKeys.length === 1 && ownKeys[0] === k0) {
          return [initial[k0], undefined];
        }
      }
    }
    const slots = allocEmptySlots();
    for (const k of Object.keys(initial)) {
      assignInitialEntry(slots, k, initial[k]);
    }
    const syms = Object.getOwnPropertySymbols(initial);
    if (syms.length > 0) {
      for (const s of syms) {
        if (isEnumerableOwnSymbol(initial, s)) {
          assignInitialEntry(slots, s, initial[s]);
        }
      }
    }
    return slots;
  };

  const readSlotOrOverflow = (slots: unknown[], key: PropertyKey): unknown => {
    const idx = findSlot(key);
    if (idx !== -1) {
      const val = slots[idx];
      return val === UNSET ? undefined : val;
    }
    const overflow = slots[slotCount] as NullRecord | undefined;
    return overflow !== undefined && Object.hasOwn(overflow, key) ? overflow[key] : undefined;
  };

  const hasSlotOrOverflow = (slots: unknown[], key: PropertyKey): boolean => {
    const idx = findSlot(key);
    if (idx !== -1) {
      return slots[idx] !== UNSET;
    }
    const overflow = slots[slotCount] as NullRecord | undefined;
    return overflow !== undefined && Object.hasOwn(overflow, key);
  };

  const writeSlotOrOverflow = (slots: unknown[], key: PropertyKey, value: unknown): void => {
    const idx = findSlot(key);
    if (idx !== -1) {
      slots[idx] = value;
      return;
    }
    let overflow = slots[slotCount] as NullRecord | undefined;
    if (overflow === undefined) {
      overflow = new ClsNullRecord();
      slots[slotCount] = overflow;
    }
    overflow[key] = value;
  };

  const snapshotSlots = (slots: unknown[]): Partial<T> => {
    const out: NullRecord = {};
    for (let i = 0; i < slotCount; i++) {
      const v = slots[i];
      const key = uniqueKeys[i];
      if (v !== UNSET && key !== undefined) {
        assignSnapshot(out, key, v);
      }
    }
    const overflow = slots[slotCount] as NullRecord | undefined;
    if (overflow !== undefined) {
      copyNullRecordToSnapshot(overflow, out);
    }
    return out as Partial<T>;
  };

  class SlottedView implements ClsView<T> {
    readonly _slots: unknown[];
    constructor(slots: unknown[]) {
      this._slots = slots;
    }
    get<K extends keyof T>(key: K): T[K] | undefined {
      return readSlotOrOverflow(this._slots, key) as T[K] | undefined;
    }
    getOrThrow<K extends keyof T>(key: K): NonNullable<T[K]> {
      const val = readSlotOrOverflow(this._slots, key);
      if (val === undefined || val === null) {
        throw missingKeyError(key);
      }
      return val as NonNullable<T[K]>;
    }
    set<K extends keyof T>(key: K, value: T[K]): void {
      writeSlotOrOverflow(this._slots, key, value);
    }
    has(key: keyof T): boolean {
      return hasSlotOrOverflow(this._slots, key);
    }
    all(): Readonly<Partial<T>> {
      return snapshotSlots(this._slots);
    }
  }

  const store = Object.freeze<ClsStore<T>>({
    run<R>(initial: Partial<T>, fn: () => R): R {
      return als.run(buildSlotsFromInitial(initial as NullRecord), fn);
    },
    get<K extends keyof T>(key: K): T[K] | undefined {
      const slots = als.getStore() as unknown[] | undefined;
      if (slots === undefined) return undefined;
      return readSlotOrOverflow(slots, key) as T[K] | undefined;
    },
    getOrThrow<K extends keyof T>(key: K): NonNullable<T[K]> {
      const slots = als.getStore() as unknown[] | undefined;
      if (slots === undefined) {
        throw inactiveError('getOrThrow');
      }
      const val = readSlotOrOverflow(slots, key);
      if (val === undefined || val === null) {
        throw missingKeyError(key);
      }
      return val as NonNullable<T[K]>;
    },
    set<K extends keyof T>(key: K, value: T[K]): void {
      const slots = als.getStore() as unknown[] | undefined;
      if (slots === undefined) {
        throw inactiveError('set');
      }
      writeSlotOrOverflow(slots, key, value);
    },
    has(key: keyof T): boolean {
      const slots = als.getStore() as unknown[] | undefined;
      return slots !== undefined && hasSlotOrOverflow(slots, key);
    },
    all(): Readonly<Partial<T>> | undefined {
      const slots = als.getStore() as unknown[] | undefined;
      return slots !== undefined ? snapshotSlots(slots) : undefined;
    },
    isActive(): boolean {
      return als.getStore() !== undefined;
    },
    accessor<K extends keyof T>(key: K): ClsAccessor<T[K]> {
      const idx = keyToSlot.get(key);
      if (idx !== undefined) {
        return Object.freeze<ClsAccessor<T[K]>>({
          get(): T[K] | undefined {
            const slots = als.getStore() as unknown[] | undefined;
            if (slots === undefined) return undefined;
            const val = slots[idx];
            return val === UNSET ? undefined : (val as T[K]);
          },
          getOrThrow(): NonNullable<T[K]> {
            const slots = als.getStore() as unknown[] | undefined;
            if (slots === undefined) {
              throw inactiveError('getOrThrow');
            }
            const val = slots[idx];
            if (val === UNSET || val === undefined || val === null) {
              throw missingKeyError(key);
            }
            return val as NonNullable<T[K]>;
          },
          set(value: T[K]): void {
            const slots = als.getStore() as unknown[] | undefined;
            if (slots === undefined) {
              throw inactiveError('set');
            }
            slots[idx] = value;
          },
          has(): boolean {
            const slots = als.getStore() as unknown[] | undefined;
            return slots !== undefined && slots[idx] !== UNSET;
          },
        });
      }
      return Object.freeze<ClsAccessor<T[K]>>({
        get(): T[K] | undefined {
          const slots = als.getStore() as unknown[] | undefined;
          if (slots === undefined) return undefined;
          const overflow = slots[slotCount] as NullRecord | undefined;
          return overflow !== undefined && Object.hasOwn(overflow, key)
            ? (overflow[key] as T[K])
            : undefined;
        },
        getOrThrow(): NonNullable<T[K]> {
          const slots = als.getStore() as unknown[] | undefined;
          if (slots === undefined) {
            throw inactiveError('getOrThrow');
          }
          const overflow = slots[slotCount] as NullRecord | undefined;
          const val =
            overflow !== undefined && Object.hasOwn(overflow, key) ? overflow[key] : undefined;
          if (val === undefined || val === null) {
            throw missingKeyError(key);
          }
          return val as NonNullable<T[K]>;
        },
        set(value: T[K]): void {
          const slots = als.getStore() as unknown[] | undefined;
          if (slots === undefined) {
            throw inactiveError('set');
          }
          let overflow = slots[slotCount] as NullRecord | undefined;
          if (overflow === undefined) {
            overflow = new ClsNullRecord();
            slots[slotCount] = overflow;
          }
          overflow[key] = value;
        },
        has(): boolean {
          const slots = als.getStore() as unknown[] | undefined;
          if (slots === undefined) return false;
          const overflow = slots[slotCount] as NullRecord | undefined;
          return overflow !== undefined && Object.hasOwn(overflow, key);
        },
      });
    },
    current(): ClsView<T> | undefined {
      const slots = als.getStore() as unknown[] | undefined;
      return slots !== undefined ? new SlottedView(slots) : undefined;
    },
  });

  class SlottedScope {
    readonly _slots: unknown[];
    constructor(slots: unknown[]) {
      this._slots = slots;
    }
    set(key: PropertyKey, value: unknown): void {
      writeSlotOrOverflow(this._slots, key, value);
    }
  }

  internalOps.set(store, {
    runEmpty<R>(fn: () => R): R {
      return als.run(allocEmptySlots(), fn);
    },
    runDirect<R>(initial: object, fn: () => R): R {
      return als.run(buildSlotsFromInitial(initial as NullRecord), fn);
    },
    runWithWriter<TCtx, R>(
      fill: (ctx: TCtx, scope: { set(key: PropertyKey, value: unknown): void }) => void,
      ctx: TCtx,
      fn: () => R,
    ): R {
      const slots = allocEmptySlots();
      fill(ctx, new SlottedScope(slots));
      return als.run(slots, fn);
    },
  });

  return store;
}

export const CLS_STORE = Symbol('@nextrush/cls/CLS_STORE') as Token<ClsStore>;

export interface ClsModuleOptions<T extends Record<string, unknown>> {
  readonly store?: ClsStore<T>;
  readonly global?: boolean;
}

export function createClsRuntime(defaultCtor?: new <S>() => AsyncStorageLike<S>) {
  function isClsSupported(): boolean {
    return typeof defaultCtor === 'function';
  }

  function createClsStore<T extends Record<string, unknown> = Record<string, unknown>>(
    options?: CreateClsStoreOptions<T>,
  ): ClsStore<T> {
    const keys = options?.keys;
    if (keys !== undefined && keys.length > 0) {
      const als = resolveStorage<unknown[]>(options?.storage, defaultCtor);
      return createSlottedStore<T>(als, keys);
    }
    const als = resolveStorage<NullRecord>(options?.storage, defaultCtor);
    return createDynamicStore<T>(als);
  }

  class ClsModule {
    readonly moduleName = 'ClsModule';

    static forRoot<T extends Record<string, unknown> = Record<string, unknown>>(
      options: ClsModuleOptions<T> = {},
    ) {
      const store = options.store ?? createClsStore<T>();
      return {
        module: ClsModule,
        global: options.global ?? true,
        providers: [
          {
            provide: CLS_STORE,
            useValue: store,
          },
        ],
        exports: [CLS_STORE],
      };
    }
  }

  return {
    isClsSupported,
    createClsStore,
    ClsModule,
  };
}

export const clsMiddleware: ClsMiddlewareFactory = Object.assign(
  function clsMiddleware<
    T extends Record<string, unknown> = Record<string, unknown>,
    TCtx = unknown,
  >(
    store: ClsStore<T>,
    setup?: (ctx: TCtx) => Partial<T>,
    options?: ClsMiddlewareOptions<TCtx>,
  ): ClsMiddleware<TCtx> {
    const ops = internalOps.get(store);
    const skip = options?.skip;

    if (ops !== undefined) {
      if (setup === undefined) {
        if (skip !== undefined) {
          return (ctx: TCtx, next: () => unknown): unknown =>
            skip(ctx) ? next() : ops.runEmpty(next);
        }
        return (_ctx: TCtx, next: () => unknown): unknown => ops.runEmpty(next);
      }
      if (skip !== undefined) {
        return (ctx: TCtx, next: () => unknown): unknown =>
          skip(ctx) ? next() : ops.runDirect(setup(ctx), next);
      }
      return (ctx: TCtx, next: () => unknown): unknown =>
        ops.runDirect(setup(ctx), next);
    }

    if (setup === undefined) {
      if (skip !== undefined) {
        return (ctx: TCtx, next: () => unknown): unknown =>
          skip(ctx) ? next() : store.run({}, next);
      }
      return (_ctx: TCtx, next: () => unknown): unknown => store.run({}, next);
    }
    if (skip !== undefined) {
      return (ctx: TCtx, next: () => unknown): unknown =>
        skip(ctx) ? next() : store.run(setup(ctx), next);
    }
    return (ctx: TCtx, next: () => unknown): unknown => store.run(setup(ctx), next);
  },
  {
    slotted<T extends Record<string, unknown> = Record<string, unknown>, TCtx = unknown>(
      store: ClsStore<T>,
      setup: (ctx: TCtx, scope: Pick<ClsView<T>, 'set'>) => void,
      options?: ClsMiddlewareOptions<TCtx>,
    ): ClsMiddleware<TCtx> {
      const ops = internalOps.get(store);
      const skip = options?.skip;

      if (ops !== undefined) {
        if (skip !== undefined) {
          return (ctx: TCtx, next: () => unknown): unknown =>
            skip(ctx) ? next() : ops.runWithWriter(setup, ctx, next);
        }
        return (ctx: TCtx, next: () => unknown): unknown =>
          ops.runWithWriter(setup, ctx, next);
      }

      if (skip !== undefined) {
        return (ctx: TCtx, next: () => unknown): unknown => {
          if (skip(ctx)) return next();
          const initial: NullRecord = new ClsNullRecord();
          setup(ctx, {
            set(key, value): void {
              if (typeof key === 'string' && (key === '__proto__' || key === 'constructor' || key === 'prototype')) return;
              initial[key as PropertyKey] = value;
            },
          });
          return store.run(initial as Partial<T>, next);
        };
      }
      return (ctx: TCtx, next: () => unknown): unknown => {
        const initial: NullRecord = new ClsNullRecord();
        setup(ctx, {
          set(key, value): void {
            if (typeof key === 'string' && (key === '__proto__' || key === 'constructor' || key === 'prototype')) return;
            initial[key as PropertyKey] = value;
          },
        });
        return store.run(initial as Partial<T>, next);
      };
    },
  },
);

type ClassCreateParamDecorator = (
  factory: (data: unknown, ctx: unknown) => unknown,
) => (data?: unknown) => ParameterDecorator;

export function createClsDecorator<
  T extends Record<string, unknown> = Record<string, unknown>,
>(store: ClsStore<T>): (key?: keyof T) => ParameterDecorator {
  return (key?: keyof T): ParameterDecorator =>
    (target, propertyKey, parameterIndex) => {
      const factory = (globalThis as Record<PropertyKey, unknown>)[
        CLASS_DECORATOR_FACTORY_SYM
      ] as ClassCreateParamDecorator | undefined;
      if (typeof factory !== 'function') {
        throw new ClsError(
          'createClsDecorator() requires @nextrush/class to be installed and imported before decorating controllers.',
          'CLS_CLASS_UNAVAILABLE',
        );
      }
      if (key !== undefined) {
        const acc = store.accessor(key);
        factory(() => acc.get())()(target, propertyKey, parameterIndex);
        return;
      }
      factory(() => store.all())()(target, propertyKey, parameterIndex);
    };
}
