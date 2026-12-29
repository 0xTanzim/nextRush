import type { Application } from '@nextrush/core';
import { toFetchHandler, type UniversalFetchOptions } from '@nextrush/runtime/web';

type FetchHandler = ReturnType<typeof toFetchHandler>;
const defaultHandlers = new WeakMap<Application, FetchHandler>();

function buildRequest(input: string | URL | Request, init?: RequestInit): Request {
  if (input instanceof Request) {
    return init !== undefined ? new Request(input, init) : input;
  }
  if (input instanceof URL) {
    return new Request(input.href, init);
  }
  const url =
    input.startsWith('http://') || input.startsWith('https://')
      ? input
      : new URL(input, 'http://localhost').href;
  return new Request(url, init);
}

export async function testRequest(
  app: Application,
  input: string | URL | Request,
  init?: RequestInit,
  options?: UniversalFetchOptions,
): Promise<Response> {
  let handler: FetchHandler;
  if (options === undefined) {
    const cached = defaultHandlers.get(app);
    if (cached !== undefined) {
      handler = cached;
    } else {
      handler = toFetchHandler(app as never);
      defaultHandlers.set(app, handler);
    }
  } else {
    handler = toFetchHandler(app as never, options);
  }
  return await handler(buildRequest(input, init));
}
