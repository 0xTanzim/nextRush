import type { Application } from '@nextrush/core';
import { createFetchHandler as createEdgeFetchHandler, type EdgeExecutionContext } from '@nextrush/adapter-edge';
import { resolveGlobalWaitUntilContext } from '@nextrush/runtime';
import type { VercelIncomingMessageLike, VercelServerResponseLike } from './platform-shapes';
import type {
  AppSource,
  VercelHandler,
  VercelHandlerOptions,
  VercelListenOptions,
  VercelRouteHandlers,
  VercelWebHandler,
} from './types';

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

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

export function toVercelWebRequest(req: VercelIncomingMessageLike): Request {
  const method = (req.method ?? 'GET').toUpperCase();
  const headers = new Headers();

  const rawHeaders = req.headers;
  for (const key in rawHeaders) {
    if (!Object.hasOwn(rawHeaders, key)) continue;
    const value = rawHeaders[key];
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, value);
    }
  }

  const proto = sanitizeProto(firstHeaderValue(rawHeaders['x-forwarded-proto']));
  const host =
    sanitizeHost(firstHeaderValue(rawHeaders['x-forwarded-host'])) ??
    sanitizeHost(firstHeaderValue(rawHeaders.host)) ??
    'localhost';
  const rawUrl = req.url ?? '/';
  const href =
    rawUrl.charCodeAt(0) === 0x2f
      ? `${proto}://${host}${rawUrl}`
      : new URL(rawUrl, `${proto}://${host}`).href;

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
  body: ReadableStream<Uint8Array>
): Promise<void> {
  const reader = body.getReader();
  const onClose = (): void => {
    reader.cancel().catch(() => undefined);
  };
  res.once?.('close', onClose);

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const canContinue = res.write(value) !== false;
      if (!canContinue && typeof res.once === 'function') {
        await new Promise<void>((resolve) => {
          res.once?.('drain', () => {
            resolve();
          });
        });
      }
    }
  } finally {
    const offClose = (res as { off?: (e: string, fn: () => void) => void; removeListener?: (e: string, fn: () => void) => void });
    if (typeof offClose.off === 'function') offClose.off('close', onClose);
    else if (typeof offClose.removeListener === 'function') offClose.removeListener('close', onClose);
    reader.releaseLock();
    if (!res.writableEnded) {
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
    return pumpVercelBody(res, response.body).catch(() => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('content-type', 'application/json');
        res.end('{"error":"Internal Server Error"}');
      }
    });
  } catch {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
      res.end('{"error":"Internal Server Error"}');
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
        res.end('Internal Server Error');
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
  const engine = createEdgeFetchHandler(appSource, {
    platform: options.platform ?? 'vercel',
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  });

  const dispatch = async (
    arg1: Request | VercelIncomingMessageLike,
    arg2?: unknown
  ): Promise<Response | undefined> => {
    if (isNodeInvocation(arg1, arg2)) {
      let webReq: Request;
      try {
        webReq = toVercelWebRequest(arg1 as VercelIncomingMessageLike);
      } catch {
        arg2.statusCode = 400;
        arg2.setHeader('content-type', 'application/json');
        arg2.end(JSON.stringify({ error: 'Bad Request' }));
        return undefined;
      }
      let trackedTasks: Promise<unknown>[] | undefined;
      const executionContext: EdgeExecutionContext = {
        waitUntil(promise: Promise<unknown>): void {
          (trackedTasks ??= []).push(promise);
        },
      };

      const webRes = await engine(webReq, executionContext);
      await writeVercelWebResponse(arg2, webRes);

      if (trackedTasks !== undefined && trackedTasks.length > 0) {
        const globalContext = resolveGlobalWaitUntilContext();

        if (globalContext && typeof globalContext.waitUntil === 'function') {
          for (const task of trackedTasks) {
            globalContext.waitUntil(task);
          }
        } else {
          let timerId: ReturnType<typeof setTimeout> | undefined;
          const timeoutPromise = new Promise((resolve) => {
            timerId = setTimeout(resolve, options.waitUntilTimeout ?? 5000);
          });
          await Promise.race([Promise.allSettled(trackedTasks), timeoutPromise]).finally(() => {
            if (timerId !== undefined) clearTimeout(timerId);
          });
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
