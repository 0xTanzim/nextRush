import { toFetchHandler, type UniversalFetchOptions } from '@nextrush/runtime/web';
import type { UniversalFetchHandler } from '@nextrush/types';
import type { Application } from '../../application';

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

export async function appRequest(
  app: Application,
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  let req: Request;
  if (input instanceof Request) {
    req = init !== undefined ? new Request(input, init) : input;
  } else if (input instanceof URL) {
    req = new Request(input.href, init);
  } else {
    const url =
      input.startsWith('http://') || input.startsWith('https://')
        ? input
        : new URL(input, 'http://localhost').href;
    req = new Request(url, init);
  }
  return await fetchFor(app)(req);
}
