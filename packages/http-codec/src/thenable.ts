export const RESOLVED_PROMISE: Promise<void> = Promise.resolve();

export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

export function createRetryableLazy<T>(loader: () => Promise<T>): () => T | Promise<T> {
  let resolved: T | undefined;
  let hasResolved = false;
  let pending: Promise<T> | undefined;

  return (): T | Promise<T> => {
    if (hasResolved) return resolved as T;
    if (pending !== undefined) return pending;
    const current = loader().then(
      (value) => {
        if (pending === current) {
          resolved = value;
          hasResolved = true;
          pending = undefined;
        }
        return value;
      },
      (err: unknown) => {
        if (pending === current) {
          pending = undefined;
        }
        throw err;
      }
    );
    pending = current;
    return current;
  };
}
