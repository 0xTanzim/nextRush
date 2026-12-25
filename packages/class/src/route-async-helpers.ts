import { isThenable } from '@nextrush/http-codec/thenable';
import type { LazyGuardContext } from './guard-context.js';
import { DEFAULT_FORBIDDEN_BODY, type CompiledGuardEntry } from './pipeline-stages.js';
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
): unknown {
  if (isThenable(allowed)) {
    return (allowed as PromiseLike<boolean>).then((ok) => {
      if ((ok as unknown) !== true) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
      return finishPlain(ctx, runDirect(ctx, slots));
    });
  }
  if (allowed !== true) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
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

export async function continuePreGuardsAsync(
  guardFns: readonly CompiledGuardEntry['fn'][],
  startIdx: number,
  pending: PromiseLike<boolean>,
  guardCtx: LazyGuardContext,
  ctx: RouteContext,
): Promise<void> {
  if (((await pending) as unknown) !== true) {
    ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
    return;
  }
  const guardCount = guardFns.length;
  for (let i = startIdx + 1; i < guardCount; i++) {
    if (((await guardFns[i]!(guardCtx)) as unknown) !== true) {
      ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
      return;
    }
  }
}
