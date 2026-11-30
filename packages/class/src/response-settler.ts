import { settleHandlerReturn } from '@nextrush/router';
import type { Context } from '@nextrush/types';
import type { RedirectMetadata, RouteContext } from './types.js';

const HAS_WEB_RESPONSE = typeof Response !== 'undefined';

export type SettleFn = (ctx: RouteContext, result: unknown) => unknown;
export type DisposeFn = (slots: unknown[]) => void | Promise<void>;
export type ErrorHandlerFn = (
  error: unknown,
  ctx: RouteContext,
  slots: unknown[] | undefined,
) => unknown;

/**
 * 1-cycle negative-IC Promise check: plain controller objects (`{ id, ok }`)
 * lack `.then`, so V8/JSC short-circuit on `!== undefined` without typeof dispatch.
 */
export function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    (value as { then?: unknown }).then !== undefined &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * Shared plain response settler delegating non-JSON payloads to `@nextrush/router`'s
 * `settleHandlerReturn`, with a single-pass fast path for plain objects & arrays.
 */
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
    if (HAS_WEB_RESPONSE && result instanceof Response) {
      return settleHandlerReturn(ctx as unknown as Context, result);
    }
  }
  ctx.status = statusCode;
  if (result === undefined) return undefined;
  return settleHandlerReturn(ctx as unknown as Context, result);
}

export function settleAsyncPlain(
  promise: PromiseLike<unknown>,
  ctx: RouteContext,
): PromiseLike<unknown> {
  return promise.then((resolved) => settlePlain(ctx, resolved));
}

export function settleAsyncStatus(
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

export async function settleAsyncWithError(
  promise: PromiseLike<unknown>,
  ctx: RouteContext,
  slots: unknown[] | undefined,
  settle: SettleFn,
  handleError: ErrorHandlerFn,
): Promise<unknown> {
  try {
    const resolved = await promise;
    return settle(ctx, resolved);
  } catch (err) {
    return handleError(err, ctx, slots);
  }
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
  await disposePromise;
  throw err;
}

export async function awaitAndDispose(
  promise: PromiseLike<unknown>,
  slots: unknown[],
  disposeSlots: DisposeFn,
): Promise<unknown> {
  try {
    return await promise;
  } finally {
    await disposeSlots(slots);
  }
}

export async function settleAsyncWithDispose(
  promise: PromiseLike<unknown>,
  ctx: RouteContext,
  slots: unknown[],
  settle: SettleFn,
  disposeSlots: DisposeFn,
): Promise<unknown> {
  try {
    const resolved = await promise;
    return settle(ctx, resolved);
  } finally {
    await disposeSlots(slots);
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
  try {
    const resolved = await promise;
    return settle(ctx, resolved);
  } catch (err) {
    return await handleError(err, ctx, slots);
  } finally {
    await disposeSlots(slots);
  }
}

/**
 * Single-pass sync/async finish for plain routes (0 duplicate Promise checks, 0 wrapper hops).
 */
export function finishPlain(ctx: RouteContext, result: unknown): unknown {
  if (typeof result === 'object' && result !== null) {
    if (
      (result as { then?: unknown }).then !== undefined &&
      typeof (result as { then?: unknown }).then === 'function'
    ) {
      return settleAsyncPlain(result as PromiseLike<unknown>, ctx);
    }
    if (ctx.responded) return result;
    const ctor = (result as { constructor?: unknown }).constructor;
    if (ctor === Array || (ctor === Object && (result as { pipe?: unknown }).pipe === undefined)) {
      return ctx.json(result);
    }
    return settleHandlerReturn(ctx as unknown as Context, result);
  }
  if (result === undefined || ctx.responded) return result;
  if (typeof result === 'function' && typeof (result as { then?: unknown }).then === 'function') {
    return settleAsyncPlain(result as unknown as PromiseLike<unknown>, ctx);
  }
  return settleHandlerReturn(ctx as unknown as Context, result);
}

/**
 * Single-pass sync/async finish for Tier 3 plain routes with error boundary.
 */
export function finishPlainWithError(
  ctx: RouteContext,
  result: unknown,
  slots: unknown[] | undefined,
  handleError: ErrorHandlerFn,
): unknown {
  if (typeof result === 'object' && result !== null) {
    if (
      (result as { then?: unknown }).then !== undefined &&
      typeof (result as { then?: unknown }).then === 'function'
    ) {
      return settleAsyncWithError(result as PromiseLike<unknown>, ctx, slots, settlePlain, handleError);
    }
    if (ctx.responded) return result;
    const ctor = (result as { constructor?: unknown }).constructor;
    if (ctor === Array || (ctor === Object && (result as { pipe?: unknown }).pipe === undefined)) {
      return ctx.json(result);
    }
    return settleHandlerReturn(ctx as unknown as Context, result);
  }
  if (result === undefined || ctx.responded) return result;
  if (typeof result === 'function' && typeof (result as { then?: unknown }).then === 'function') {
    return settleAsyncWithError(
      result as unknown as PromiseLike<unknown>,
      ctx,
      slots,
      settlePlain,
      handleError,
    );
  }
  return settleHandlerReturn(ctx as unknown as Context, result);
}

/**
 * Single-pass sync/async finish for `@HttpCode(201)` status-only routes without
 * `@SetHeader` or `@Redirect`.
 */
export function finishStatus(ctx: RouteContext, result: unknown, statusCode: number): unknown {
  if (typeof result === 'object' && result !== null) {
    if (
      (result as { then?: unknown }).then !== undefined &&
      typeof (result as { then?: unknown }).then === 'function'
    ) {
      return settleAsyncStatus(result as PromiseLike<unknown>, ctx, statusCode);
    }
    if (ctx.responded) return result;
    const ctor = (result as { constructor?: unknown }).constructor;
    if (ctor === Array || (ctor === Object && (result as { pipe?: unknown }).pipe === undefined)) {
      ctx.status = statusCode;
      return ctx.json(result);
    }
    if (HAS_WEB_RESPONSE && result instanceof Response) {
      return settleHandlerReturn(ctx as unknown as Context, result);
    }
    ctx.status = statusCode;
    return settleHandlerReturn(ctx as unknown as Context, result);
  }
  if (ctx.responded) return result;
  ctx.status = statusCode;
  if (result === undefined) return undefined;
  if (typeof result === 'function' && typeof (result as { then?: unknown }).then === 'function') {
    return settleAsyncStatus(result as unknown as PromiseLike<unknown>, ctx, statusCode);
  }
  return settleHandlerReturn(ctx as unknown as Context, result);
}

/**
 * Boot-specializes response settlement (RFC-050 aligned via `@nextrush/router`).
 */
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
          for (let i = 0; i < headers.length; i++) {
            const pair = headers[i]!;
            result.headers.set(pair[0], pair[1]);
          }
        } catch {
          // Immutable Web Response headers (e.g. from fetch()) — leave intact.
        }
      }
      return settleHandlerReturn(ctx as unknown as Context, result);
    }

    if (headers) {
      for (let i = 0; i < headers.length; i++) {
        const pair = headers[i]!;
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
      ctx.status = statusCode;
    }
    if (result === undefined) {
      return undefined;
    }
    return settleHandlerReturn(ctx as unknown as Context, result);
  };
}
