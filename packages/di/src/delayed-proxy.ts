import { DIError } from './errors.js';
import { DISPOSED_SLOT_ARRAYS } from './lifecycle.js';

type BoundMethodFn = (...args: unknown[]) => unknown;
const DELAYED_BOUND_FN_CACHE = new WeakMap<object, Map<PropertyKey, BoundMethodFn>>();

const ACTIVE_SCOPE_SLOTS_STACK: (unknown[] | undefined)[] = [];

export function getCurrentScopeSlots(): unknown[] | undefined {
  return ACTIVE_SCOPE_SLOTS_STACK.length > 0
    ? ACTIVE_SCOPE_SLOTS_STACK[ACTIVE_SCOPE_SLOTS_STACK.length - 1]
    : undefined;
}

export function runWithScopeSlots<T>(slots: unknown[] | undefined, fn: () => T): T {
  ACTIVE_SCOPE_SLOTS_STACK.push(slots);
  try {
    return fn();
  } finally {
    ACTIVE_SCOPE_SLOTS_STACK.pop();
  }
}

export function createDelayedProxy(
  resolveTarget: () => object,
  slotsToCheck?: unknown[],
  isDisposed?: () => boolean,
): object {
  const getTarget = (): object => {
    if (
      (slotsToCheck !== undefined && DISPOSED_SLOT_ARRAYS.has(slotsToCheck)) ||
      isDisposed?.() === true
    ) {
      throw new DIError('Request scope has already been disposed', 'DI_SCOPE_DISPOSED');
    }
    return resolveTarget();
  };

  return new Proxy(Object.create(null) as object, {
    get(_target, prop) {
      const instance = getTarget();
      const value: unknown = Reflect.get(instance, prop, instance);
      if (typeof value !== 'function') return value;
      let cache = DELAYED_BOUND_FN_CACHE.get(instance);
      let bound = cache?.get(prop);
      if (!bound) {
        bound = (value as BoundMethodFn).bind(instance);
        if (!cache) {
          cache = new Map();
          DELAYED_BOUND_FN_CACHE.set(instance, cache);
        }
        cache.set(prop, bound);
      }
      return bound;
    },
    set(_target, prop, value) {
      const instance = getTarget();
      return Reflect.set(instance, prop, value, instance);
    },
    has(_target, prop) {
      return Reflect.has(getTarget(), prop);
    },
    ownKeys() {
      return Reflect.ownKeys(getTarget());
    },
    getOwnPropertyDescriptor(_target, prop) {
      return Reflect.getOwnPropertyDescriptor(getTarget(), prop);
    },
    getPrototypeOf() {
      return Reflect.getPrototypeOf(getTarget());
    },
  });
}
