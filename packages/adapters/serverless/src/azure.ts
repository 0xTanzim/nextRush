import { createFetchHandler as createEdgeFetchHandler } from '@nextrush/adapter-edge';
import type { Application } from '@nextrush/core';
import { NextRushError } from '@nextrush/errors';
import { decodeTextBytes } from '@nextrush/runtime';
import { createServerlessAdapter } from './adapter';
import { dispatchToPlatformResponse } from './direct';
import { azure, type AzureEvent, type AzureResult } from './mappers/azure';
import {
  buildServerlessHeaders,
  buildServerlessRequest,
  isCompressedContentEncoding,
  isTextualContentType,
  normalizeAzureUrl,
} from './mappers/_shared';
import { base64ToBytes, bytesToBase64 } from './mappers/_v2';
import type { AzureCookieLike, AzureHttpRequestLike, AzureHttpResponseLike } from './platform-shapes';
import type { AppSource, ServerlessHandler, ServerlessHandlerOptions } from './types';

export async function toAzureEvent(req: AzureHttpRequestLike): Promise<AzureEvent> {
  const headers = Object.create(null) as Record<string, string | undefined>;
  let contentType = '';
  let contentEncoding: string | undefined;
  for (const [name, value] of req.headers) {
    const lower = name.toLowerCase();
    if (lower === 'content-type') {
      headers[name] = value;
      contentType = value;
    } else if (lower === 'content-encoding') {
      contentEncoding = contentEncoding === undefined ? value : `${contentEncoding},${value}`;
      headers['content-encoding'] = contentEncoding;
    } else {
      headers[name] = value;
    }
  }

  const method = req.method;
  const bodilessMethod = method.toUpperCase() === 'GET' || method.toUpperCase() === 'HEAD';

  let body: string | undefined;
  let isBase64Encoded = false;

  if (!bodilessMethod) {
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > 0) {
      const isText =
        isTextualContentType(contentType) && !isCompressedContentEncoding(contentEncoding ?? null);
      body = isText ? decodeTextBytes(bytes) : bytesToBase64(bytes);
      isBase64Encoded = !isText;
    }
  }

  return {
    method,
    url: req.url,
    headers,
    ...(body !== undefined ? { body, isBase64Encoded } : {}),
  };
}

function parseSetCookie(line: string): AzureCookieLike {
  let end = line.indexOf(';');
  const first = (end === -1 ? line : line.slice(0, end)).trim();
  const eqIdx = first.indexOf('=');
  const name = eqIdx === -1 ? first : first.slice(0, eqIdx).trim();
  const value = eqIdx === -1 ? '' : first.slice(eqIdx + 1).trim();

  const cookie: AzureCookieLike = { name, value };

  while (end !== -1) {
    const start = end + 1;
    end = line.indexOf(';', start);
    const attr = (end === -1 ? line.slice(start) : line.slice(start, end)).trim();
    if (attr.length === 0) continue;
    const attrEq = attr.indexOf('=');
    const attrName = (attrEq === -1 ? attr : attr.slice(0, attrEq)).toLowerCase().trim();
    const attrVal = attrEq === -1 ? '' : attr.slice(attrEq + 1).trim();

    if (attrName === 'path') {
      cookie.path = attrVal;
    } else if (attrName === 'domain') {
      cookie.domain = attrVal;
    } else if (attrName === 'httponly') {
      cookie.httpOnly = true;
    } else if (attrName === 'secure') {
      cookie.secure = true;
    } else if (attrName === 'samesite') {
      const lower = attrVal.toLowerCase();
      if (lower === 'strict') cookie.sameSite = 'Strict';
      else if (lower === 'lax') cookie.sameSite = 'Lax';
      else if (lower === 'none') cookie.sameSite = 'None';
    } else if (attrName === 'max-age') {
      const parsed = parseInt(attrVal, 10);
      if (!Number.isNaN(parsed)) cookie.maxAge = parsed;
    } else if (attrName === 'expires') {
      const d = new Date(attrVal);
      if (!Number.isNaN(d.getTime())) cookie.expires = d;
    }
  }

  return cookie;
}

export function toAzureResponse(result: AzureResult): AzureHttpResponseLike {
  return {
    status: result.status,
    headers: result.headers,
    ...(result.cookies !== undefined && result.cookies.length > 0
      ? { cookies: result.cookies.map(parseSetCookie) }
      : {}),
    body: result.isBase64Encoded ? base64ToBytes(result.body) : result.body,
  };
}

/**
 * Create an Azure Functions (v4) HTTP handler for a NextRush app — a true
 * drop-in for the v4 programming model's `HttpHandler` signature.
 *
 * @param app - The NextRush application.
 * @param options - Optional Tier-2 tuning ({@link ServerlessHandlerOptions}).
 * @returns A handler `(req, ctx?) => Promise<HttpResponseInit-shaped>`.
 *
 * @see {@link createAzureEventHandler} for the struct-based path (fixture
 * testing, custom bridges, non-standard hosts).
 *
 * @example
 * ```typescript
 * functions.http('api', { handler: createAzureHandler(app) });
 * ```
 */
export function createAzureHandler(
  app: AppSource<Application>,
  options: ServerlessHandlerOptions = {}
): (req: AzureHttpRequestLike, ctx?: unknown) => Promise<AzureHttpResponseLike> {
  const engine = createEdgeFetchHandler(app, {
    platform: 'azure',
    cloudflare: false,
    requirePlatformPeerIp: true,
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  });
  return async (req: AzureHttpRequestLike, ctx?: unknown): Promise<AzureHttpResponseLike> => {
    if (ctx !== null && typeof ctx === 'object' && 'callbackWaitsForEmptyEventLoop' in ctx) {
      (ctx as { callbackWaitsForEmptyEventLoop: boolean }).callbackWaitsForEmptyEventLoop = false;
    }
    const out = await dispatchToPlatformResponse(
      engine,
      await toAzureRequest(req),
      ctx,
      options.waitUntilTimeout
    );
    return {
      status: out.status,
      headers: out.headers,
      ...(out.cookies.length > 0 ? { cookies: out.cookies.map(parseSetCookie) } : {}),
      body: out.body,
    };
  };
}

async function toAzureRequest(req: AzureHttpRequestLike): Promise<Request> {
  if (typeof req.method !== 'string') {
    throw new NextRushError(
      '[nextrush/serverless] The azure mapper received an event with no method. This usually means ' +
        "the request-to-event bridge at your function's entry point is incomplete — check that it maps " +
        "req.method onto the event's method field before calling the handler.",
      { code: 'SERVERLESS_INVALID_EVENT', status: 400 }
    );
  }
  if (typeof req.url !== 'string') {
    throw new NextRushError(
      '[nextrush/serverless] The azure mapper received an event with no url. This usually means the ' +
        "request-to-event bridge at your function's entry point is incomplete — check that it maps " +
        "req.url onto the event's url field before calling the handler.",
      { code: 'SERVERLESS_INVALID_EVENT', status: 400 }
    );
  }

  const headers = buildServerlessHeaders('azure', req.headers);

  const method = req.method.toUpperCase();
  const bodilessMethod = method === 'GET' || method === 'HEAD';
  let body: BodyInit | undefined;
  if (!bodilessMethod) {
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > 0) body = bytes as unknown as BodyInit;
  }

  return buildServerlessRequest('azure', normalizeAzureUrl(req.url), {
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
  });
}

/**
 * Create an Azure Functions (v4) handler over the {@link AzureEvent} struct.
 *
 * @remarks
 * This is `createAzureHandler`'s pre-RFC-027 behavior, kept unchanged and
 * explicitly named — the honest answer for fixture tests, a custom bridge, or
 * a host whose request shape isn't v4-standard.
 *
 * @param app - The NextRush application instance, or an async factory producing one.
 * @param options - Optional Tier-2 tuning ({@link ServerlessHandlerOptions}).
 * @returns A handler `(event) => Promise<result>` over the Azure v4 request essentials.
 *
 * @see {@link createAzureHandler} for the true drop-in over the real v4 `HttpRequest`.
 */
export function createAzureEventHandler(
  app: AppSource<Application>,
  options: ServerlessHandlerOptions = {}
): ServerlessHandler<AzureEvent, AzureResult> {
  return createServerlessAdapter<AzureEvent, AzureResult>({
    mappers: [azure],
    provider: 'azure',
    platform: 'azure',
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.waitUntilTimeout !== undefined ? { waitUntilTimeout: options.waitUntilTimeout } : {}),
  }).createHandler(app);
}
