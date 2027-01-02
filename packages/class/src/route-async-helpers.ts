import { isThenable } from '@nextrush/http-codec/thenable';
import { denyGuardResponse } from './pipeline-stages.js';
import {
  combineWithPrimaryError,
  finishPlain,
  waitDisposeAndThrow,
} from './response-settler.js';
import type { RouteContext } from './types.js';
import { VALIDATION_ABORTED, type ValidationOutcome } from './validation.js';

export function finishGuardPlainAsync(
  allowed: unknown,
  ctx: RouteContext,
  slots: unknown[] | undefined,
  runDirect: (ctx: RouteContext, slots?: unknown[]) => unknown,
  denyStatus: 401 | 403 | 404 = 403,
): unknown {
  if (isThenable(allowed)) {
    return (allowed as PromiseLike<boolean>).then((ok) => {
      if ((ok as unknown) !== true) return denyGuardResponse(ctx, denyStatus, true);
      return finishPlain(ctx, runDirect(ctx, slots));
    });
  }
  if (allowed !== true) return denyGuardResponse(ctx, denyStatus, true);
  return finishPlain(ctx, runDirect(ctx, slots));
}

export function finishAsyncValidatedPlain(
  pending: PromiseLike<ValidationOutcome>,
  ctx: RouteContext,
  runDirect: (ctx: RouteContext) => unknown,
): PromiseLike<unknown> {
  return pending.then((outcome) => {
    if (outcome === VALIDATION_ABORTED) return undefined;
    return finishPlain(ctx, runDirect(ctx));
  });
}

export function disposeAfterPrimaryError(
  slots: unknown[],
  disposeSlots: (slots: unknown[]) => void | Promise<void>,
  err: unknown,
): never | Promise<never> {
  let d: void | Promise<void>;
  try {
    d = disposeSlots(slots);
  } catch (disposalErr) {
    throw combineWithPrimaryError(err, disposalErr);
  }
  if (d !== undefined && isThenable(d)) return waitDisposeAndThrow(d, err);
  throw err;
}
