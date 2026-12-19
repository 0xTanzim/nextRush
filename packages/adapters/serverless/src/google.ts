import type { Application } from '@nextrush/core';
import { decodeTextBytes } from '@nextrush/runtime';
import { createServerlessAdapter } from './adapter';
import { gcf, type GcfEvent, type GcfResult } from './mappers/gcf';
import { TEXT_CONTENT_TYPE, base64ToBytes, bytesToBase64 } from './mappers/_v2';
import type { GcfHttpRequest, GcfHttpResponse } from './platform-shapes';
import type { AppSource, ServerlessHandler, ServerlessHandlerOptions } from './types';

export function toGcfEvent(req: GcfHttpRequest): GcfEvent {
  const method = req.method;
  const path = req.path ?? req.originalUrl ?? req.url ?? '/';
  const headers: Record<string, string | string[] | undefined> = { ...req.headers };
  const bodilessMethod = method.toUpperCase() === 'GET' || method.toUpperCase() === 'HEAD';

  let body: string | undefined;
  let isBase64Encoded = false;

  if (!bodilessMethod) {
    if (req.rawBody !== undefined) {
      const contentType = firstHeaderValue(headers['content-type']) ?? '';
      const isText = req.rawBody.length === 0 || TEXT_CONTENT_TYPE.test(contentType);
      body = isText ? decodeTextBytes(req.rawBody) : bytesToBase64(req.rawBody);
      isBase64Encoded = !isText;
    } else if (typeof req.body === 'string') {
      body = req.body;
    } else if (req.body !== undefined) {
      console.warn(
        '[nextrush/serverless] createGoogleHandler received a request whose body was already ' +
          "parsed (functions-framework's req.body) with no req.rawBody available. The raw bytes " +
          "can't be recovered from a parsed object, so the body was omitted rather than sending a " +
          "corrupted \"[object Object]\" string. This usually means a non-standard host populated " +
          'req.body without rawBody — use createGoogleEventHandler with your own bridge if this ' +
          'host never provides rawBody.'
      );
    }
  }

  return {
    method,
    path,
    ...(req.query !== undefined ? { query: req.query } : {}),
    headers,
    ...(body !== undefined ? { body, isBase64Encoded } : {}),
  };
}

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function writeGcfResult(res: GcfHttpResponse, result: GcfResult): void {
  res.status(result.statusCode);
  const hdrs = result.headers;
  let mergedCookies: string[] | undefined;
  for (const name in hdrs) {
    const value = hdrs[name];
    if (value === undefined) continue;
    if (name.length === 10 && name.toLowerCase() === 'set-cookie') {
      mergedCookies ??= [];
      mergedCookies.push(value);
      continue;
    }
    res.setHeader(name, value);
  }
  const resultCookies = result.cookies;
  if (mergedCookies !== undefined) {
    if (resultCookies !== undefined && resultCookies.length > 0) {
      for (const cookie of resultCookies) {
        if (!mergedCookies.includes(cookie)) mergedCookies.push(cookie);
      }
    }
    res.setHeader('Set-Cookie', mergedCookies);
  } else if (resultCookies !== undefined && resultCookies.length > 0) {
    res.setHeader('Set-Cookie', resultCookies);
  }
  res.send(result.isBase64Encoded ? base64ToBytes(result.body) : result.body);
}

export function createGoogleHandler(
  app: AppSource<Application>,
  options: ServerlessHandlerOptions = {}
): (req: GcfHttpRequest, res: GcfHttpResponse) => Promise<void> {
  const eventHandler = createGoogleEventHandler(app, options);
  return async (req: GcfHttpRequest, res: GcfHttpResponse): Promise<void> => {
    try {
      const result = await eventHandler(toGcfEvent(req));
      writeGcfResult(res, result);
    } catch (err) {
      console.error('[nextrush/serverless] Unhandled error in Google Cloud Function handler:', err);
      if (!res.headersSent) {
        res.status(500);
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.send(JSON.stringify({ error: 'Internal Server Error' }));
      }
    }
  };
}

/**
 * Create a Google Cloud Functions handler over the {@link GcfEvent} struct.
 *
 * @remarks
 * This is `createGoogleHandler`'s pre-RFC-027 behavior, kept unchanged and
 * explicitly named — the honest answer for fixture tests, a custom bridge, or
 * a host whose request shape isn't functions-framework-standard.
 *
 * @param app - The NextRush application instance, or an async factory producing one.
 * @param options - Optional Tier-2 tuning ({@link ServerlessHandlerOptions}).
 * @returns A handler `(event) => Promise<result>` over the GCF request essentials.
 *
 * @see {@link createGoogleHandler} for the true drop-in over the real `req`/`res`.
 */
export function createGoogleEventHandler(
  app: AppSource<Application>,
  options: ServerlessHandlerOptions = {}
): ServerlessHandler<GcfEvent, GcfResult> {
  return createServerlessAdapter<GcfEvent, GcfResult>({
    mappers: [gcf],
    provider: 'gcf',
    platform: 'gcf',
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
  }).createHandler(app);
}

/**
 * Alias of {@link createGoogleHandler}, naming the platform (Google Cloud
 * Functions) rather than the vendor (P4-1) — matches
 * `createCloudflareHandler`/`createLambdaHandler`'s platform-named
 * convention. Both names are fully supported; `createGoogleHandler` remains
 * canonical since it is what most users search for.
 */
export const createGcfHandler = createGoogleHandler;
