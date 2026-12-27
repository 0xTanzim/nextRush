import type { Context } from '@nextrush/types';
import { isThenable } from '@nextrush/http-codec/thenable';
import { settleHandlerReturn } from '@nextrush/stage/exec';
import type { RedirectMetadata, RouteContext } from './types.js';

const HAS_WEB_RESPONSE = typeof Response !== 'undefined';

type SettleFn = (ctx: RouteContext, result: unknown) => unknown;
type DisposeFn = (slots: unknown[]) => void | Promise<void>;
export type ErrorHandlerFn = (
  error: unknown,
  ctx: RouteContext,
  slots: unknown[] | undefined,
) => unknown;



export function settlePlain(ctx: RouteContext, result: unknown): unknown {
  if (ctx.responded || result === undefined) return result;
  if (typeof result === 'object' && result !== null) {
    const ctor = (result as { constructor?: unknown }).constructor;
    if (ctor === Array || (ctor === Object && (result as { pipe?: unknown }).pipe === undefined)) {
      return ctx.json(result);
    }
  }
  return settleHandlerReturn(ctx as unknown as Context, result);
}

export function settleStatus(ctx: RouteContext, result: unknown, statusCode: number): unknown {
  if (ctx.responded) return result;
  if (typeof result === 'object' && result !== null) {
    const ctor = (result as { constructor?: unknown }).constructor;
    if (ctor === Array || (ctor === Object && (result as { pipe?: unknown }).pipe === undefined)) {
      ctx.status = statusCode;
      return ctx.json(result);
    }
  }
  if (!(HAS_WEB_RESPONSE && result instanceof Response)) {
    ctx.status = statusCode;
  }
  if (result === undefined) return undefined;
  return settleHandlerReturn(ctx as unknown as Context, result);
}

function settleAsyncPlain(
  promise: PromiseLike<unknown>,
  ctx: RouteContext,
): PromiseLike<unknown> {
  return promise.then((resolved) => settlePlain(ctx, resolved));
}

function settleAsyncStatus(
  promise: PromiseLike<unknown>,
  ctx: RouteContext,
  statusCode: number,
): PromiseLike<unknown> {
  return promise.then((resolved) => settleStatus(ctx, resolved, statusCode));
}

export function settleAsyncWithMeta(
  promise: PromiseLike<unknown>,
  ctx: RouteContext,
  settle: SettleFn,
): PromiseLike<unknown> {
  return promise.then((resolved) => settle(ctx, resolved));
}

export function settleAsyncWithError(
  promise: PromiseLike<unknown>,
  ctx: RouteContext,
  slots: unknown[] | undefined,
  settle: SettleFn,
  handleError: ErrorHandlerFn,
): Promise<unknown> {
  return (promise as Promise<unknown>).then(
    (resolved) => settle(ctx, resolved),
  ).catch((err: unknown) => handleError(err, ctx, slots));
}

export function combineWithPrimaryError(primaryErr: unknown, disposalErr: unknown): unknown {
  if (typeof SuppressedError === 'function') {
    return new SuppressedError(
      disposalErr,
      primaryErr,
      'Resource disposal failed after handler error',
    );
  }
  if (primaryErr instanceof Error) {
    Object.assign(primaryErr, { suppressed: disposalErr });
  }
  return primaryErr;
}

export function waitDisposeAndReturn(
  disposePromise: PromiseLike<void>,
  value: unknown,
): PromiseLike<unknown> {
  return disposePromise.then(() => value);
}

export async function waitDisposeAndThrow(
  disposePromise: PromiseLike<void>,
  err: unknown,
): Promise<never> {
  try {
    await disposePromise;
  } catch (disposalErr) {
    throw combineWithPrimaryError(err, disposalErr);
  }
  throw err;
}

export async function awaitAndDispose(
  promise: PromiseLike<unknown>,
  slots: unknown[],
  disposeSlots: DisposeFn,
): Promise<unknown> {
  let failed = false;
  let primaryErr: unknown;
  try {
    return await promise;
  } catch (err) {
    failed = true;
    primaryErr = err;
    throw err;
  } finally {
    try {
      await disposeSlots(slots);
    } catch (disposalErr) {
      if (failed) {
        // eslint-disable-next-line no-unsafe-finally
        throw combineWithPrimaryError(primaryErr, disposalErr);
      }
      // eslint-disable-next-line no-unsafe-finally
      throw disposalErr;
    }
  }
}

export async function settleAsyncWithDispose(
  promise: PromiseLike<unknown>,
  ctx: RouteContext,
  slots: unknown[],
  settle: SettleFn,
  disposeSlots: DisposeFn,
): Promise<unknown> {
  let failed = false;
  let primaryErr: unknown;
  try {
    const resolved = await promise;
    return settle(ctx, resolved);
  } catch (err) {
    failed = true;
    primaryErr = err;
    throw err;
  } finally {
    try {
      await disposeSlots(slots);
    } catch (disposalErr) {
      if (failed) {
        // eslint-disable-next-line no-unsafe-finally
        throw combineWithPrimaryError(primaryErr, disposalErr);
      }
      // eslint-disable-next-line no-unsafe-finally
      throw disposalErr;
    }
  }
}

export async function settleAsyncWithErrorAndDispose(
  promise: PromiseLike<unknown>,
  ctx: RouteContext,
  slots: unknown[],
  settle: SettleFn,
  handleError: ErrorHandlerFn,
  disposeSlots: DisposeFn,
): Promise<unknown> {
  const errState = { failed: false, primaryErr: undefined as unknown };
  try {
    const resolved = await promise;
    return settle(ctx, resolved);
  } catch (err) {
    try {
      return await handleError(err, ctx, slots);
    } catch (filterErr) {
      errState.failed = true;
      errState.primaryErr = filterErr;
      throw filterErr;
    }
  } finally {
    try {
      await disposeSlots(slots);
    } catch (disposalErr) {
      if (errState.failed) {
        // eslint-disable-next-line no-unsafe-finally
        throw combineWithPrimaryError(errState.primaryErr, disposalErr);
      }
      // eslint-disable-next-line no-unsafe-finally
      throw disposalErr;
    }
  }
}

export function finishPlain(ctx: RouteContext, result: unknown): unknown {
  if (isThenable(result)) return settleAsyncPlain(result, ctx);
  return settlePlain(ctx, result);
}

export function finishPlainWithError(
  ctx: RouteContext,
  result: unknown,
  slots: unknown[] | undefined,
  handleError: ErrorHandlerFn,
): unknown {
  if (isThenable(result)) {
    return settleAsyncWithError(result, ctx, slots, settlePlain, handleError);
  }
  return settlePlain(ctx, result);
}

export function finishStatus(ctx: RouteContext, result: unknown, statusCode: number): unknown {
  if (isThenable(result)) return settleAsyncStatus(result, ctx, statusCode);
  return settleStatus(ctx, result, statusCode);
}

export function buildSettler(
  statusCode: number | undefined,
  headers: readonly (readonly [string, string])[] | undefined,
  redirect: RedirectMetadata | undefined,
): SettleFn {
  if (statusCode === undefined && !headers && !redirect) {
    return settlePlain;
  }
  if (statusCode !== undefined && !headers && !redirect) {
    return (ctx: RouteContext, result: unknown): unknown => settleStatus(ctx, result, statusCode);
  }

  return (ctx: RouteContext, result: unknown): unknown => {
    if (ctx.responded) return result;

    if (HAS_WEB_RESPONSE && result instanceof Response) {
      if (headers) {
        try {
          for (const pair of headers) {
            result.headers.set(pair[0], pair[1]);
          }
        } catch {
          void 0;
        }
      }
      return settleHandlerReturn(ctx as unknown as Context, result);
    }

    if (headers) {
      for (const pair of headers) {
        ctx.set(pair[0], pair[1]);
      }
    }

    if (redirect) {
      const targetUrl =
        typeof result === 'object' &&
        result !== null &&
        'url' in result &&
        typeof (result as { url?: unknown }).url === 'string'
          ? (result as { url: string }).url
          : redirect.url;
      const targetStatus =
        typeof result === 'object' &&
        result !== null &&
        'status' in result &&
        typeof (result as { status?: unknown }).status === 'number'
          ? (result as { status: number }).status
          : redirect.status;

      if (typeof ctx.redirect === 'function') {
        return ctx.redirect(targetUrl, targetStatus);
      }
      ctx.set('location', targetUrl);
      ctx.status = targetStatus;
      return ctx.send('');
    }

    if (statusCode !== undefined) {
      return settleStatus(ctx, result, statusCode);
    }
    return settlePlain(ctx, result);
  };
}
