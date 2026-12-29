import { createFetchHandler as createEdgeFetchHandler } from '@nextrush/adapter-edge';
import { jsonErrorResponse } from '@nextrush/runtime/web';
import type { Application } from '@nextrush/core';
import { NextRushError, toErrorEnvelope } from '@nextrush/errors';
import { decodeTextBytes } from '@nextrush/runtime/core';
import { createServerlessAdapter } from './adapter';
import { dispatchToPlatformResponse, type PlatformResponse } from './direct';
import { gcf, gcfUrl, type GcfEvent, type GcfResult } from './mappers/gcf';
import {
  buildServerlessHeaders,
  buildServerlessRequest,
  firstHeaderValue,
  isCompressedContentEncoding,
  isTextualContentType,
} from './mappers/_shared';
import {
  appendPlatformHop,
  base64ToBytes,
  bytesToBase64,
  readPlatformSourceIp,
} from './mappers/_v2';
import type { GcfHttpRequest, GcfHttpResponse } from './platform-shapes';
import type { AppSource, ServerlessHandler, ServerlessHandlerOptions } from './types';

function readHeaderCaseInsensitive(
  headers: Record<string, string | string[] | undefined>,
  targetLower: string,
  joinArrays = false
): string | undefined {
  if (!joinArrays) {
    const direct = headers[targetLower];
    if (direct !== undefined) return firstHeaderValue(direct);
    for (const key in headers) {
      if (Object.hasOwn(headers, key) && key.toLowerCase() === targetLower) {
        const value = headers[key];
        if (value !== undefined) return firstHeaderValue(value);
      }
    }
    return undefined;
  }
  let joined: string | undefined;
  for (const key in headers) {
    if (Object.hasOwn(headers, key) && key.toLowerCase() === targetLower) {
      const value = headers[key];
      if (value === undefined) continue;
      const part = Array.isArray(value) ? value.join(',') : value;
      joined = joined === undefined ? part : `${joined},${part}`;
    }
  }
  return joined;
}

export function toGcfEvent(req: GcfHttpRequest): GcfEvent {
  const method = req.method;
  const path = req.path ?? req.originalUrl ?? req.url ?? '/';
  const headers: Record<string, string | string[] | undefined> = { ...req.headers };
  const bodilessMethod = method.toUpperCase() === 'GET' || method.toUpperCase() === 'HEAD';

  let body: string | undefined;
  let isBase64Encoded = false;

  if (!bodilessMethod) {
    if (req.rawBody !== undefined) {
      const contentType = readHeaderCaseInsensitive(headers, 'content-type') ?? '';
      const contentEncoding = readHeaderCaseInsensitive(headers, 'content-encoding', true) ?? null;
      const isText =
        req.rawBody.length === 0 ||
        (isTextualContentType(contentType) && !isCompressedContentEncoding(contentEncoding));
      body = isText ? decodeTextBytes(req.rawBody) : bytesToBase64(req.rawBody);
      isBase64Encoded = !isText;
    } else if (typeof req.body === 'string') {
      body = req.body;
    } else if (req.body !== undefined) {
      warnParsedBodyWithoutRawBytes();
    }
  }

  // Only read socket.remoteAddress; Express req.ip honors trust proxy and may reflect spoofed headers.
  const sourceIp = readPlatformSourceIp(req.socket?.remoteAddress);

  return {
    method,
    path,
    ...(req.query !== undefined ? { query: req.query } : {}),
    headers,
    ...(body !== undefined ? { body, isBase64Encoded } : {}),
    ...(sourceIp !== '' ? { sourceIp } : {}),
  };
}

function toGcfBinaryPayload(bytes: Uint8Array): Uint8Array {
  return typeof Buffer !== 'undefined' && !Buffer.isBuffer(bytes)
    ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : bytes;
}

export function writeGcfResult(res: GcfHttpResponse, result: GcfResult): void {
  res.status(result.statusCode);
  const hdrs = result.headers;
  let mergedCookies: string[] | undefined;
  for (const name in hdrs) {
    if (!Object.hasOwn(hdrs, name)) continue;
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
  res.send(result.isBase64Encoded ? toGcfBinaryPayload(base64ToBytes(result.body)) : result.body);
}

export function createGoogleHandler(
  app: AppSource<Application>,
  options: ServerlessHandlerOptions = {}
): (req: GcfHttpRequest, res: GcfHttpResponse) => Promise<void> {
  const engine = createEdgeFetchHandler(app, {
    platform: 'gcf',
    cloudflare: false,
    requirePlatformPeerIp: true,
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  });
  return async (req: GcfHttpRequest, res: GcfHttpResponse): Promise<void> => {
    const platformPeerIp = readPlatformSourceIp(req.socket?.remoteAddress);
    let out: PlatformResponse;
    try {
      const request = toGcfRequest(req, platformPeerIp);
      out = await dispatchToPlatformResponse(
        engine,
        request,
        undefined,
        options.waitUntilTimeout,
        platformPeerIp
      );
    } catch (err) {
      if (err instanceof NextRushError && err.status === 400) {
        if (!res.headersSent) {
          res.status(400);
          res.setHeader('content-type', 'application/json; charset=utf-8');
          res.send(JSON.stringify(toErrorEnvelope(err)));
        }
        return;
      }
      console.error('[nextrush/serverless] Unhandled error in Google Cloud Function handler:', err);
      if (!res.headersSent) {
        const errorResponse = jsonErrorResponse(500, 'Internal Server Error');
        res.status(errorResponse.status);
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.send(await errorResponse.text());
      }
      return;
    }
    res.status(out.status);
    for (const [name, value] of Object.entries(out.headers)) {
      res.setHeader(name, value);
    }
    if (out.cookies.length > 0) res.setHeader('Set-Cookie', out.cookies);
    res.send(out.body instanceof Uint8Array ? toGcfBinaryPayload(out.body) : out.body);
  };
}

function toGcfRequest(req: GcfHttpRequest, platformPeerIp: string): Request {
  if (typeof req.method !== 'string') {
    throw new NextRushError(
      '[nextrush/serverless] The gcf mapper received an event with no method. This usually means the ' +
        "request-to-event bridge at your function's entry point is incomplete — check that it maps " +
        "req.method onto the event's method field before calling the handler.",
      { code: 'SERVERLESS_INVALID_EVENT', status: 400 }
    );
  }

  const headers = buildServerlessHeaders(
    'gcf',
    req.headers as Record<string, string | string[] | undefined> | null | undefined
  );
  appendPlatformHop(headers, platformPeerIp);

  const method = req.method.toUpperCase();
  const bodilessMethod = method === 'GET' || method === 'HEAD';
  let body: BodyInit | undefined;
  if (!bodilessMethod) {
    if (req.rawBody !== undefined) {
      if (req.rawBody.length > 0) body = req.rawBody as unknown as BodyInit;
    } else if (typeof req.body === 'string' && req.body !== '') {
      body = req.body;
    } else if (req.body !== undefined) {
      warnParsedBodyWithoutRawBytes();
    }
  }

  return buildServerlessRequest(
    'gcf',
    gcfUrl(req.path ?? req.originalUrl ?? req.url ?? '/', req.query),
    {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
    }
  );
}

function warnParsedBodyWithoutRawBytes(): void {
  console.warn(
    '[nextrush/serverless] createGoogleHandler received a request whose body was already ' +
      "parsed (functions-framework's req.body) with no req.rawBody available. The raw bytes " +
      "can't be recovered from a parsed object, so the body was omitted rather than sending a " +
      "corrupted \"[object Object]\" string. This usually means a non-standard host populated " +
      'req.body without rawBody — use createGoogleEventHandler with your own bridge if this ' +
      'host never provides rawBody.'
  );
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
    ...(options.waitUntilTimeout !== undefined ? { waitUntilTimeout: options.waitUntilTimeout } : {}),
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
