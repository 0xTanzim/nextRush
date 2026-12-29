import type { Application } from '@nextrush/core';
import { toFetchHandler, type UniversalFetchOptions } from '@nextrush/runtime/web';
import { testRequest } from '@nextrush/testing';
import type { UniversalFetchHandler } from '@nextrush/types';

const handlerCache = new WeakMap<object, UniversalFetchHandler>();

export function fetchFor(
  app: Application,
  options?: UniversalFetchOptions,
): UniversalFetchHandler {
  if (options !== undefined) {
    return toFetchHandler(app as never, options);
  }
  let cached = handlerCache.get(app);
  if (cached === undefined) {
    cached = toFetchHandler(app as never);
    handlerCache.set(app, cached);
  }
  return cached;
}

export function appFetch(
  app: Application,
  request: Request,
  envOrServerOrInfoOrCtx?: unknown,
  executionCtx?: unknown,
): Response | Promise<Response> {
  return fetchFor(app)(request, envOrServerOrInfoOrCtx, executionCtx);
}

export function appRequest(
  app: Application,
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  return testRequest(app, input, init);
}
