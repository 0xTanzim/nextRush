import type { Application } from '@nextrush/core';
import type { AppSource } from '@nextrush/types';

export type { AppSource };

function isFactory(source: AppSource<Application>): source is () => Application | Promise<Application> {
  return typeof source === 'function';
}

export function memoizeAppSource(source: AppSource<Application>): () => Promise<Application> {
  if (!isFactory(source)) {
    const app = source;
    return () => Promise.resolve(app);
  }

  let cached: Promise<Application> | undefined;
  return (): Promise<Application> => {
    cached ??= Promise.resolve(source()).catch((err: unknown) => {
      cached = undefined;
      throw err;
    });
    return cached;
  };
}

export type AfterFn = (task: () => void | Promise<void>) => void;

let afterPromise: Promise<AfterFn | undefined> | undefined;

export function resolveAfter(): Promise<AfterFn | undefined> {
  afterPromise ??= import('next/server')
    .then((mod: unknown) => {
      const candidate = (mod as { after?: unknown }).after;
      return typeof candidate === 'function' ? (candidate as AfterFn) : undefined;
    })
    .catch(() => undefined);
  return afterPromise;
}
