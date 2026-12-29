import { memoizeAppSource } from '@nextrush/runtime/core';
import type { AppSource } from '@nextrush/types';

export type { AppSource };
export { memoizeAppSource };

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
