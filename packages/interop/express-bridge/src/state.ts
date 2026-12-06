import type { Context } from '@nextrush/types';
import { isDenylisted } from './surface';

export function isSafeStateKey(key: string | symbol): boolean {
  return !isDenylisted(key);
}

export function projectState(ctx: Context, key: string | symbol, value: unknown): boolean {
  if (!isSafeStateKey(key)) {
    return false;
  }
  Object.defineProperty(ctx.state, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return true;
}

export function readState(ctx: Context, key: string | symbol): unknown {
  if (!isSafeStateKey(key)) {
    return undefined;
  }
  return (ctx.state as Record<string | symbol, unknown>)[key];
}
