function prototypeOf(value: object): object | null {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto !== null && typeof proto === 'object' ? proto : null;
}

export function wrapObjectMethods<T extends object>(
  target: T,
  wrapMethod: (fn: (...args: never[]) => unknown, name: string) => (...args: never[]) => unknown,
  namespace: string,
): T {
  const out = Object.create(null) as Record<PropertyKey, unknown>;
  const seen = new Set<PropertyKey>();

  const consider = (obj: object): void => {
    for (const key of Reflect.ownKeys(obj)) {
      if (seen.has(key) || key === 'constructor') continue;
      const desc = Object.getOwnPropertyDescriptor(obj, key);
      if (desc === undefined) continue;
      seen.add(key);

      if (typeof desc.value === 'function') {
        const original = desc.value as (...args: never[]) => unknown;
        const bound = ((...args: never[]): unknown =>
          Reflect.apply(original, target, args) as unknown) as (...args: never[]) => unknown;
        Object.defineProperty(out, key, {
          value: wrapMethod(bound, `${namespace}.${String(key)}`),
          writable: true,
          enumerable: true,
          configurable: true,
        });
        continue;
      }

      if (desc.get !== undefined || desc.set !== undefined) {
        const hasGet = desc.get !== undefined;
        const hasSet = desc.set !== undefined;
        Object.defineProperty(out, key, {
          get: hasGet
            ? (): unknown => Reflect.get(obj, key, target)
            : undefined,
          set: hasSet
            ? (value: unknown): void => {
                Reflect.set(obj, key, value, target);
              }
            : undefined,
          enumerable: desc.enumerable,
          configurable: true,
        });
        continue;
      }

      Object.defineProperty(out, key, {
        get: (): unknown => Reflect.get(target, key),
        set: (value: unknown): void => {
          Reflect.set(target, key, value);
        },
        enumerable: desc.enumerable ?? true,
        configurable: true,
      });
    }
  };

  consider(target);
  let proto = prototypeOf(target);
  while (proto !== null && proto !== Object.prototype) {
    consider(proto);
    proto = prototypeOf(proto);
  }
  return out as T;
}
