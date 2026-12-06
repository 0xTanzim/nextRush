import type { AppSource } from '@nextrush/types';

function isFactory<TApp>(source: AppSource<TApp>): source is () => TApp | Promise<TApp> {
  return typeof source === 'function';
}

export function resolveAppSourceSync<TApp>(source: AppSource<TApp>): TApp | undefined {
  return isFactory(source) ? undefined : source;
}

export function memoizeAppSource<TApp>(source: AppSource<TApp>): () => Promise<TApp> {
  if (!isFactory(source)) {
    const app = source;
    return () => Promise.resolve(app);
  }

  let cached: Promise<TApp> | undefined;
  return (): Promise<TApp> => {
    cached ??= Promise.resolve(source()).catch((err: unknown) => {
      cached = undefined;
      throw err;
    });
    return cached;
  };
}
