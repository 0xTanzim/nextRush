import { AsyncLocalStorage } from 'node:async_hooks';
import { createToken, type Token } from '@nextrush/di';
import { ClsContextNotActiveError, ClsError, ClsUnsupportedRuntimeError } from './errors.js';

export interface AsyncStorageLike<T> {
  getStore(): T | undefined;
  run<R>(store: T, callback: () => R): R;
}

export interface ClsStore<T extends Record<string, unknown> = Record<string, unknown>> {
  run<R>(initial: Partial<T>, fn: () => R): R;
  get<K extends keyof T>(key: K): T[K] | undefined;
  getOrThrow<K extends keyof T>(key: K): NonNullable<T[K]>;
  set<K extends keyof T>(key: K, value: T[K]): void;
  has<K extends keyof T>(key: K): boolean;
  all(): Readonly<Partial<T>> | undefined;
  isActive(): boolean;
}

export interface CreateClsStoreOptions<T extends Record<string, unknown>> {
  readonly storage?: AsyncStorageLike<Map<keyof T, unknown>> | null;
}

export function createClsStore<T extends Record<string, unknown> = Record<string, unknown>>(
  options?: CreateClsStoreOptions<T>,
): ClsStore<T> {
  let als: AsyncStorageLike<Map<keyof T, unknown>>;
  if (options && 'storage' in options) {
    if (!options.storage) {
      throw new ClsUnsupportedRuntimeError();
    }
    als = options.storage;
  } else {
    if (typeof AsyncLocalStorage !== 'function') {
      throw new ClsUnsupportedRuntimeError();
    }
    als = new AsyncLocalStorage<Map<keyof T, unknown>>();
  }

  return Object.freeze<ClsStore<T>>({
    run<R>(initial: Partial<T>, fn: () => R): R {
      const map = new Map<keyof T, unknown>();
      for (const k of Reflect.ownKeys(initial) as (keyof T)[]) {
        map.set(k, initial[k]);
      }
      return als.run(map, fn);
    },

    get<K extends keyof T>(key: K): T[K] | undefined {
      return als.getStore()?.get(key) as T[K] | undefined;
    },

    getOrThrow<K extends keyof T>(key: K): NonNullable<T[K]> {
      const store = als.getStore();
      if (!store) throw new ClsContextNotActiveError(key as PropertyKey);
      const val = store.get(key);
      if (val === undefined || val === null) {
        const label = String(key);
        throw new ClsError(
          `CLS key "${label}" is not set in the current request context. Pass it in clsMiddleware(store, setup) or call store.set("${label}", value) first.`,
          'CLS_KEY_NOT_FOUND',
        );
      }
      return val as NonNullable<T[K]>;
    },

    set<K extends keyof T>(key: K, value: T[K]): void {
      const store = als.getStore();
      if (!store) throw new ClsContextNotActiveError(key as PropertyKey);
      store.set(key, value);
    },

    has<K extends keyof T>(key: K): boolean {
      const store = als.getStore();
      return store !== undefined && store.has(key);
    },

    all(): Readonly<Partial<T>> | undefined {
      const store = als.getStore();
      if (!store) return undefined;
      const out: Record<PropertyKey, unknown> = Object.create(null);
      for (const [k, v] of store) {
        out[k as PropertyKey] = v;
      }
      return Object.freeze(out) as Readonly<Partial<T>>;
    },

    isActive(): boolean {
      return als.getStore() !== undefined;
    },
  });
}

export const CLS_STORE: Token<ClsStore> = createToken<ClsStore>('@nextrush/cls/CLS_STORE');

export type ClsMiddleware<TCtx = unknown> = (ctx: TCtx, next: () => unknown) => unknown;

export function clsMiddleware<
  T extends Record<string, unknown> = Record<string, unknown>,
  TCtx = unknown,
>(
  store: ClsStore<T>,
  setup?: (ctx: TCtx) => Partial<T>,
): ClsMiddleware<TCtx> {
  return (ctx: TCtx, next: () => unknown): unknown => {
    const initial = setup ? setup(ctx) : {};
    return store.run(initial, () => next());
  };
}

export interface ClsModuleOptions<T extends Record<string, unknown>> {
  readonly store?: ClsStore<T>;
  readonly global?: boolean;
}

export class ClsModule {
  static forRoot<T extends Record<string, unknown> = Record<string, unknown>>(
    options: ClsModuleOptions<T> = {},
  ) {
    const store = options.store ?? createClsStore<T>();
    return {
      module: ClsModule,
      global: options.global ?? true,
      providers: [{ provide: CLS_STORE, useValue: store }],
      exports: [CLS_STORE],
    };
  }
}
