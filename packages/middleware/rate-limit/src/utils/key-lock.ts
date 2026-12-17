export type KeyLock = {
  runExclusive<T>(key: string, task: () => Promise<T>): Promise<T>;
};

export function createKeyLock(): KeyLock {
  const tails = new Map<string, Promise<unknown>>();

  return {
    runExclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
      const prev = tails.get(key) ?? Promise.resolve();
      const curr = prev.then(task, task);
      tails.set(key, curr);
      return curr.finally(() => {
        if (tails.get(key) === curr) {
          tails.delete(key);
        }
      }) as Promise<T>;
    },
  };
}
