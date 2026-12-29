import type { Application } from '@nextrush/core';
import { NextRushError, toErrorEnvelope } from '@nextrush/errors';
import { createFetchHandler as createEdgeFetchHandler, type EdgeExecutionContext } from '@nextrush/adapter-edge';
import { memoizeAppSource, resolveAppSourceSync } from '@nextrush/runtime/core';
import { jsonErrorResponse, resolveGlobalWaitUntilContext } from '@nextrush/runtime/web';
import type { ProxyTrust } from '@nextrush/types';
import { drainTrackedWaitUntils, ServerlessWaitTracker } from './adapter';
import { firstHeaderValue, validateServerlessUrl } from './mappers/_shared';
import { appendPlatformHop, readPlatformSourceIp } from './mappers/_v2';
import type { VercelIncomingMessageLike, VercelServerResponseLike } from './platform-shapes';
import type {
  AppSource,
  VercelHandler,
  VercelHandlerOptions,
  VercelListenOptions,
  VercelRouteHandlers,
  VercelWebHandler,
} from './types';

function sanitizeProto(raw: string | undefined): 'http' | 'https' {
  if (!raw) return 'https';
  const lower = raw.trim().toLowerCase();
  return lower === 'http' || lower === 'https' ? lower : 'https';
}

const VALID_AUTHORITY_RE =
  /^(?:\[[0-9a-fA-F:]+\]|[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*)(?::\d{1,5})?$/;

function sanitizeHost(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return VALID_AUTHORITY_RE.test(trimmed) ? trimmed : undefined;
}

export function toVercelWebRequest(
  req: VercelIncomingMessageLike,
  proxy: ProxyTrust = false
): Request {
  const trustProxy =
    (typeof proxy === 'number' && proxy > 0) ||
    (Array.isArray(proxy) && proxy.length > 0);
  const method = (req.method ?? 'GET').toUpperCase();
  const headers = new Headers();

  let rawHostHeader: string | undefined;
  let rawForwardedProto: string | undefined;
  let rawForwardedHost: string | undefined;

  const rawHeaders = req.headers;
  for (const key in rawHeaders) {
    if (!Object.hasOwn(rawHeaders, key)) continue;
    const lower = key.toLowerCase();
    const value = rawHeaders[key];
    if (value === undefined) continue;
    if (lower === 'host' && rawHostHeader === undefined) {
      rawHostHeader = firstHeaderValue(value);
    } else if (lower === 'x-forwarded-proto' && rawForwardedProto === undefined) {
      rawForwardedProto = firstHeaderValue(value);
    } else if (lower === 'x-forwarded-host' && rawForwardedHost === undefined) {
      rawForwardedHost = firstHeaderValue(value);
    }
    if (
      !trustProxy &&
      (lower === 'x-forwarded-proto' ||
        lower === 'x-forwarded-host' ||
        lower === 'forwarded')
    ) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, value);
    }
  }

  const proto = trustProxy ? sanitizeProto(rawForwardedProto) : 'https';
  const host =
    (trustProxy ? sanitizeHost(rawForwardedHost) : undefined) ??
    sanitizeHost(rawHostHeader) ??
    'localhost';
  const rawUrl = validateServerlessUrl('vercel', req.url ?? '/');
  const href = `${proto}://${host}${rawUrl}`;

  const isBodiless = method === 'GET' || method === 'HEAD';
  let body: BodyInit | undefined;

  if (!isBodiless) {
    if (typeof req.rawBody === 'string' || req.rawBody instanceof Uint8Array) {
      body = req.rawBody as BodyInit;
    } else if (typeof req.body === 'string' || req.body instanceof Uint8Array) {
      body = req.body as BodyInit;
    } else if (req.body !== null && typeof req.body === 'object') {
      if (typeof Buffer !== 'undefined' && Buffer.isBuffer(req.body)) {
        body = new Uint8Array(req.body) as unknown as BodyInit;
      } else {
        body = JSON.stringify(req.body);
      }
    } else if (typeof (req as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === 'function') {
      const fromFn = (ReadableStream as unknown as { from?: (it: unknown) => ReadableStream }).from;
      if (typeof fromFn === 'function') {
        body = fromFn(req) as unknown as BodyInit;
      }
    }
  }

  const init: RequestInit = {
    method,
    headers,
    ...(body !== undefined ? { body, duplex: 'half' } as RequestInit : {}),
    ...(req.signal !== undefined ? { signal: req.signal } : {}),
  };

  return new Request(href, init);
}

const RESOLVED_VOID: Promise<void> = Promise.resolve();

function writeVercelHead(res: VercelServerResponseLike, response: Response): void {
  res.statusCode = response.status;
  if (response.statusText) {
    res.statusMessage = response.statusText;
  }

  response.headers.forEach((value, key) => {
    if (key !== 'set-cookie') res.setHeader(key, value);
  });

  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) {
    res.setHeader('Set-Cookie', cookies);
  }
}

async function pumpVercelBody(
  res: VercelServerResponseLike,
  body: ReadableStream<Uint8Array>,
  state: { disconnected: boolean }
): Promise<void> {
  const reader = body.getReader();
  let resolveDrain: (() => void) | undefined;
  let drainHandler: (() => void) | undefined;
  let completedNormally = false;
  const removeListener = (event: string, listener: () => void): void => {
    const target = res as {
      off?: (name: string, handler: () => void) => void;
      removeListener?: (name: string, handler: () => void) => void;
    };
    if (typeof target.off === 'function') target.off(event, listener);
    else target.removeListener?.(event, listener);
  };
  const onClose = (): void => {
    state.disconnected = true;
    resolveDrain?.();
    if (drainHandler !== undefined) removeListener('drain', drainHandler);
    reader.cancel().catch(() => undefined);
  };
  res.once?.('close', onClose);

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (state.disconnected || res.writableEnded) break;
      if (done) {
        completedNormally = true;
        break;
      }
      const canContinue = res.write(value) !== false;
      if (!canContinue && typeof res.once !== 'function') {
        throw new NextRushError('Vercel response cannot wait for stream backpressure without an event listener.', {
          code: 'NR_VERCEL_BACKPRESSURE_UNSUPPORTED',
          fix: 'Use a Vercel response implementation that supports drain event listeners.',
        });
      }
      if (!canContinue) {
        await new Promise<void>((resolve) => {
          drainHandler = (): void => {
            drainHandler = undefined;
            resolveDrain = undefined;
            resolve();
          };
          resolveDrain = (): void => {
            if (drainHandler !== undefined) removeListener('drain', drainHandler);
            drainHandler = undefined;
            resolveDrain = undefined;
            resolve();
          };
          res.once?.('drain', drainHandler);
        });
      }
    }
  } finally {
    const offClose = (res as { off?: (e: string, fn: () => void) => void; removeListener?: (e: string, fn: () => void) => void });
    if (typeof offClose.off === 'function') offClose.off('close', onClose);
    else if (typeof offClose.removeListener === 'function') offClose.removeListener('close', onClose);
    if (drainHandler !== undefined) removeListener('drain', drainHandler);
    reader.releaseLock();
    if (completedNormally && !state.disconnected && !res.writableEnded) {
      res.end();
    }
  }
}

export function writeVercelWebResponse(
  res: VercelServerResponseLike,
  response: Response
): Promise<void> {
  try {
    writeVercelHead(res, response);
    if (response.body === null) {
      res.end();
      return RESOLVED_VOID;
    }
    const state = { disconnected: false };
    return pumpVercelBody(res, response.body, state).catch(async (err: unknown) => {
      if (!res.headersSent) {
        const errorResponse = jsonErrorResponse(500, 'Internal Server Error');
        res.statusCode = errorResponse.status;
        res.setHeader('content-type', 'application/json');
        res.end(await errorResponse.text());
      } else if (!state.disconnected && !res.writableEnded) {
        const destroy = (res as VercelServerResponseLike & {
          destroy?: (error?: Error) => unknown;
        }).destroy;
        if (typeof destroy === 'function') {
          destroy.call(
            res,
            err instanceof Error ? err : new Error('Vercel response stream failed.')
          );
        } else {
          res.end();
        }
      }
    });
  } catch {
    if (!res.headersSent) {
      const errorResponse = jsonErrorResponse(500, 'Internal Server Error');
      res.statusCode = errorResponse.status;
      res.setHeader('content-type', 'application/json');
      return errorResponse.text().then((body) => {
        res.end(body);
      });
    }
    return RESOLVED_VOID;
  }
}

export function isServerlessEnvironment(): boolean {
  if (typeof process === 'undefined') return false;
  const env = process.env;
  return Boolean(
    env.VERCEL ??
      env.VERCEL_ENV ??
      env.NOW_REGION ??
      env.AWS_LAMBDA_FUNCTION_NAME ??
      env.LAMBDA_TASK_ROOT ??
      env.K_SERVICE ??
      env.FUNCTION_TARGET ??
      env.FUNCTIONS_WORKER_RUNTIME
  );
}

export function isStandaloneEnvironment(): boolean {
  return !isServerlessEnvironment();
}

export async function listenIfStandalone(
  appOrHandler: AppSource<Application> | VercelHandler,
  options: VercelListenOptions = {}
): Promise<unknown> {
  if (isServerlessEnvironment()) {
    return undefined;
  }

  const handler =
    typeof appOrHandler === 'function' && 'fetch' in appOrHandler
      ? appOrHandler
      : createVercelHandler(appOrHandler);

  const envPort = typeof process !== 'undefined' ? process.env.PORT : undefined;
  const port =
    options.port ?? (envPort ? parseInt(envPort, 10) : 3000);
  const host = options.host ?? '0.0.0.0';

  if (typeof (globalThis as unknown as { Bun?: { serve: (opts: unknown) => unknown } }).Bun !== 'undefined') {
    const bun = (globalThis as unknown as { Bun: { serve: (opts: unknown) => unknown } }).Bun;
    const server = bun.serve({
      port,
      hostname: host,
      fetch: handler.fetch,
    });
    options.onListen?.({ port, host });
    return server;
  }

  if (typeof (globalThis as unknown as { Deno?: { serve: (opts: unknown, h: unknown) => unknown } }).Deno?.serve === 'function') {
    const deno = (globalThis as unknown as { Deno: { serve: (opts: unknown, h: unknown) => unknown } }).Deno;
    return deno.serve(
      {
        port,
        hostname: host,
        onListen: () => options.onListen?.({ port, host }),
      },
      handler.fetch
    );
  }

  const http = await import('node:http');
  const server = http.createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch(() => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify(
            toErrorEnvelope(
              new NextRushError('Internal Server Error', {
                code: 'INTERNAL_SERVER_ERROR',
                status: 500,
                severity: 'error',
                retryable: false,
                expose: true,
              })
            )
          )
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      options.onListen?.({ port, host });
      resolve(server);
    });
  });
}

function isNodeInvocation(
  _arg1: unknown,
  arg2: unknown
): arg2 is VercelServerResponseLike {
  return (
    typeof arg2 === 'object' &&
    arg2 !== null &&
    typeof (arg2 as VercelServerResponseLike).setHeader === 'function' &&
    typeof (arg2 as VercelServerResponseLike).end === 'function'
  );
}

export function createVercelHandler(
  appSource: AppSource<Application>,
  options: VercelHandlerOptions = {}
): VercelHandler {
  const memoizedSource =
    typeof appSource === 'function' ? memoizeAppSource(appSource) : appSource;
  const syncApp = resolveAppSourceSync(memoizedSource);
  let resolvedProxy: ProxyTrust | undefined =
    options.proxy ?? (syncApp !== undefined ? (syncApp.options.proxy ?? false) : undefined);

  const engine = createEdgeFetchHandler(memoizedSource, {
    platform: options.platform ?? 'vercel',
    cloudflare: false,
    requirePlatformPeerIp: true,
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  });

  const dispatch = async (
    arg1: Request | VercelIncomingMessageLike,
    arg2?: unknown
  ): Promise<Response | undefined> => {
    if (isNodeInvocation(arg1, arg2)) {
      if (resolvedProxy === undefined && typeof memoizedSource === 'function') {
        try {
          const app = await memoizedSource();
          resolvedProxy = options.proxy ?? app.options.proxy ?? false;
        } catch {
          const errorResponse = jsonErrorResponse(500, 'Internal Server Error');
          arg2.statusCode = errorResponse.status;
          arg2.setHeader('content-type', 'application/json');
          arg2.end(await errorResponse.text());
          return undefined;
        }
      }
      let webReq: Request;
      try {
        webReq = toVercelWebRequest(
          arg1 as VercelIncomingMessageLike,
          resolvedProxy ?? false
        );
      } catch {
        const errorResponse = jsonErrorResponse(400, 'Bad Request');
        arg2.statusCode = errorResponse.status;
        arg2.setHeader('content-type', 'application/json');
        arg2.end(await errorResponse.text());
        return undefined;
      }
      const waitTracker = new ServerlessWaitTracker();
      const platformPeerIp = readPlatformSourceIp(
        (arg1 as VercelIncomingMessageLike).socket?.remoteAddress
      );
      appendPlatformHop(webReq.headers, platformPeerIp);

      const webRes = await engine(webReq, waitTracker, platformPeerIp);
      await writeVercelWebResponse(arg2, webRes);

      const trackedTasks = waitTracker.tracked;
      if (trackedTasks !== undefined && trackedTasks.length > 0) {
        const globalContext = resolveGlobalWaitUntilContext();

        if (globalContext && typeof globalContext.waitUntil === 'function') {
          for (const task of trackedTasks) {
            globalContext.waitUntil(task);
          }
        } else {
          await drainTrackedWaitUntils(
            undefined,
            trackedTasks,
            undefined,
            options.waitUntilTimeout
          );
        }
      }
      return undefined;
    }
    return engine(arg1 as Request, arg2 as EdgeExecutionContext | undefined);
  };

  const universalHandler = ((
    arg1: Request | VercelIncomingMessageLike,
    arg2?: unknown
  ) => dispatch(arg1, arg2)) as VercelHandler;

  const webHandler: VercelWebHandler = (request, ctx) => {
    const res = engine(request, ctx as EdgeExecutionContext | undefined);
    return res instanceof Promise ? res : Promise.resolve(res);
  };

  const routeHandlers: VercelRouteHandlers = {
    GET: webHandler,
    POST: webHandler,
    PUT: webHandler,
    PATCH: webHandler,
    DELETE: webHandler,
    HEAD: webHandler,
    OPTIONS: webHandler,
  };

  Object.assign(universalHandler, routeHandlers);
  (universalHandler as unknown as { fetch: VercelWebHandler }).fetch = webHandler;
  (universalHandler as unknown as { listenIfStandalone: (opts?: VercelListenOptions) => Promise<unknown> }).listenIfStandalone = (
    opts?: VercelListenOptions
  ) => listenIfStandalone(universalHandler, opts);

  return universalHandler;
}
