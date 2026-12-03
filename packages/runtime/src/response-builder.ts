/**
 * @nextrush/runtime - Web Response Builder
 *
 * A composable collaborator that owns the Web (Fetch API) response-building
 * logic shared by the Bun, Deno, and Edge contexts (audit F-04b). Each
 * per-runtime context composes one `WebResponseBuilder` instead of copy-pasting
 * ~200 lines of `json`/`send`/`html`/`redirect`/`set`/`getResponse` logic.
 *
 * The builder records into the shared {@link OutgoingResponse} rather than
 * holding private state, so middleware that runs after the handler reaches the
 * same record the adapter flushes. A `Response` is materialised only by
 * {@link WebResponseBuilder.getResponse}, once, after the chain settles.
 *
 * Two guarantees hold for every body method:
 *
 * 1. **A body is resolved before the response is committed.** The record is
 *    marked committed only once the bytes to write exist, so a value that cannot
 *    be serialized throws with the response untouched and the application error
 *    handler can still answer (see `serializeJson`).
 * 2. **Finalization never returns an unanswered error.** An error status that
 *    nothing wrote is answered with the framework's error envelope rather than
 *    returned as an empty response (see `unansweredErrorBody`).
 *
 * @packageDocumentation
 */

import type { ResponseBody } from '@nextrush/types';
import { isBodylessResponse } from './header-guards';
import { OutgoingResponse } from './outgoing-response';
import { prepareBody } from './response-body';
import { serializeJson } from './serialize-json';
import { LAST_RESORT_ERROR_STATUS, unansweredErrorBody } from './unanswered-response';

/**
 * JSON is always UTF-8 and RFC 8259 §8.1 defines no `charset` parameter for it,
 * so the bare media type is the correct value. It is also the only value Deno's
 * `Response` constructor accepts for its static-response fast path — the
 * parameterised form costs ~1µs per request there (header-list validation and a
 * native re-map) while `application/json` skips both.
 */
export const JSON_CONTENT_TYPE = 'application/json';
/** Deno's static-response fast-path literal for text (see `response-body.ts`). */
export const TEXT_CONTENT_TYPE = 'text/plain;charset=UTF-8';
export const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';

/**
 * Pre-built static header bags and `ResponseInit` descriptors. Passing a pre-built
 * `Headers` instance avoids JS-object property enumeration and per-request header
 * validation inside Bun/JSC (`-32.9%`) and Undici (`-22.9%`) while keeping each
 * constructed `Response.headers` cleanly isolated.
 */
function makeStaticHeaders(contentType: string): HeadersInit {
  return new Headers({ 'Content-Type': contentType });
}

const freezeInit = (status: number, headers?: HeadersInit): ResponseInit =>
  Object.freeze(headers !== undefined ? { status, headers } : { status });

export const STATIC_JSON_HEADERS: HeadersInit = makeStaticHeaders(JSON_CONTENT_TYPE);
export const STATIC_TEXT_HEADERS: HeadersInit = makeStaticHeaders(TEXT_CONTENT_TYPE);
export const STATIC_HTML_HEADERS: HeadersInit = makeStaticHeaders(HTML_CONTENT_TYPE);

export const STATIC_JSON_200_INIT: ResponseInit = freezeInit(200, STATIC_JSON_HEADERS);
export const STATIC_JSON_201_INIT: ResponseInit = freezeInit(201, STATIC_JSON_HEADERS);
export const STATIC_JSON_404_INIT: ResponseInit = freezeInit(404, STATIC_JSON_HEADERS);
export const STATIC_JSON_500_INIT: ResponseInit = freezeInit(500, STATIC_JSON_HEADERS);

export const STATIC_JSON_404_BODY = '{"error":"Not Found"}';

export const STATIC_TEXT_200_INIT: ResponseInit = freezeInit(200, STATIC_TEXT_HEADERS);
export const STATIC_HTML_200_INIT: ResponseInit = freezeInit(200, STATIC_HTML_HEADERS);
const STATIC_204_INIT: ResponseInit = freezeInit(204);

export function staticJsonInit(status: number): ResponseInit {
  if (status === 200) return STATIC_JSON_200_INIT;
  if (status === 404) return STATIC_JSON_404_INIT;
  if (status === 201) return STATIC_JSON_201_INIT;
  if (status === 500) return STATIC_JSON_500_INIT;
  return { status, headers: STATIC_JSON_HEADERS };
}

export function staticKindInit(status: number, kind: number): ResponseInit {
  if (kind <= 1) return staticJsonInit(status);
  const headers = kind === 2 ? STATIC_TEXT_HEADERS : STATIC_HTML_HEADERS;
  if (status === 200) return kind === 2 ? STATIC_TEXT_200_INIT : STATIC_HTML_200_INIT;
  return { status, headers };
}

/**
 * Owns the Web response state and the response-writing methods for the
 * Fetch-API adapters (Bun/Deno/Edge).
 *
 * @remarks
 * Kept as the public/testable class facade over the shared helper functions
 * (`writeJsonResponse`, `writeSendResponse`, `writeRedirectResponse`,
 * `finishRecordResponse`) so `WebContextBase` can allocate zero wrapper objects
 * on the hot path while sharing identical edge-case semantics.
 */
export class WebResponseBuilder {
  private readonly method: string;
  private readonly _record = new OutgoingResponse();

  /**
   * A streamed body. Streams are never recorded: the record's body is the
   * serialized form, and a stream has no serialized form to rewrite.
   */
  private _stream?: ReadableStream<Uint8Array>;

  /** The one materialised `Response`; `getResponse` is idempotent. */
  private _response?: Response;

  /**
   * @param method - The (upper-cased) request method, used for body suppression.
   */
  constructor(method: string) {
    this.method = method;
  }

  /** The recorded outgoing response, reachable by response-aware middleware. */
  get record(): OutgoingResponse {
    return this._record;
  }

  /** Whether a response has been committed. */
  get responded(): boolean {
    return this._record.committed;
  }

  /** Mark the response committed out-of-band (e.g. after wiring a stream). */
  markResponded(): void {
    this._record.commit();
  }

  /** Send a JSON response. */
  json(data: unknown, status: number): void {
    writeJsonResponse(this._record, data, status);
  }

  /** Send text/binary/stream/object response, auto-detecting the content type. */
  send(data: ResponseBody, status: number): void {
    const stream = writeSendResponse(this.method, this._record, data, status);
    if (stream !== undefined) this._stream = stream;
  }

  /** Send an HTML response. */
  html(content: string, status: number): void {
    writeHtmlResponse(this._record, content, status);
  }

  /** Send a redirect. Body is `text/plain` to avoid HTML injection via URLs. */
  redirect(url: string, status: number): void {
    writeRedirectResponse(this._record, url, status);
  }

  /** Wire a byte stream as the response body (drained by the runtime). */
  sendStream(source: ReadableStream<Uint8Array>, status: number): void {
    if (this._record.committed) return;

    this._record.status = status;
    this._stream = source;
    this._record.commit();
  }

  /** Set a response header, guarding CRLF injection and accumulating cookies. */
  set(field: string, value: string | number | string[]): void {
    this._record.set(field, value);
  }

  /**
   * Materialize the accumulated `Response` exactly once.
   *
   * @param fallbackStatus - The context status to use when no body method has
   *   committed a specific status yet.
   */
  getResponse(fallbackStatus: number): Response {
    const cached = this._response;
    if (cached !== undefined) return cached;

    const built = finishRecordResponse(this.method, fallbackStatus, this._record, this._stream);
    if (this._record.flushed) this._response = built;
    return built;
  }
}

/** @internal Shared commit helper on an `OutgoingResponse`. */
export function commitRecordBody(
  record: OutgoingResponse,
  body: string | null,
  contentType: string,
  status: number
): void {
  if (record.committed) return;
  record.status = status;
  record.setBody(body, contentType);
}

/** @internal Shared JSON serializer + commit on an `OutgoingResponse`. */
export function writeJsonResponse(record: OutgoingResponse, data: unknown, status: number): void {
  if (record.committed) return;
  commitRecordBody(record, serializeJson(data), JSON_CONTENT_TYPE, status);
}

/** @internal Shared HTML commit on an `OutgoingResponse`. */
export function writeHtmlResponse(record: OutgoingResponse, content: string, status: number): void {
  commitRecordBody(record, content, HTML_CONTENT_TYPE, status);
}

/** @internal Shared `send()` preparation + commit; returns the stream when streaming. */
export function writeSendResponse(
  method: string,
  record: OutgoingResponse,
  data: ResponseBody,
  status: number
): ReadableStream<Uint8Array> | undefined {
  if (record.committed) return undefined;

  const prepared = prepareBody(data, record.hasHeader('Content-Type'));
  record.status = status;

  if (isStream(prepared.body)) {
    if (isBodylessResponse(method, status)) {
      void prepared.body.cancel().catch((): undefined => undefined);
      record.setBody(null);
      return undefined;
    }
    if (prepared.contentType !== undefined) {
      record.set('Content-Type', prepared.contentType);
    }
    record.commit();
    return prepared.body;
  }

  record.setBody(toRecordedBody(prepared.body), prepared.contentType);
  if (prepared.contentLength !== undefined) {
    record.set('Content-Length', String(prepared.contentLength));
  }
  return undefined;
}

/** @internal Shared `redirect()` commit on an `OutgoingResponse`. */
export function writeRedirectResponse(record: OutgoingResponse, url: string, status: number): void {
  if (record.committed) return;
  record.status = status;
  record.set('Location', url);
  record.setBody(`Redirecting to ${url}`, TEXT_CONTENT_TYPE);
}

function commitFallbackRecord(record: OutgoingResponse, fallbackStatus: number): void {
  record.status = fallbackStatus;
  if (fallbackStatus >= LAST_RESORT_ERROR_STATUS) {
    record.setBody(JSON.stringify(unansweredErrorBody(fallbackStatus)), JSON_CONTENT_TYPE);
  }
}

/** @internal Shared finalization + flush state transition on an `OutgoingResponse`. */
export function finishRecordResponse(
  method: string,
  fallbackStatus: number,
  record: OutgoingResponse,
  stream: ReadableStream<Uint8Array> | undefined
): Response {
  if (!record.committed) commitFallbackRecord(record, fallbackStatus);
  if (!record.enterFlush()) return buildResponse(method, record, stream);
  let succeeded = false;
  try {
    const built = buildResponse(method, record, stream);
    succeeded = true;
    return built;
  } finally {
    record.finishFlush(succeeded);
  }
}

/** Whether a prepared body is a byte stream rather than a serialized body. */
function isStream(body: BodyInit | null): body is ReadableStream<Uint8Array> {
  return typeof body === 'object' && body !== null && 'getReader' in body;
}

/** Narrow the prepared body to the serialized forms the record holds. */
function toRecordedBody(body: BodyInit | null): string | Uint8Array | null {
  if (body === null || typeof body === 'string' || body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return null;
}

/**
 * Construct a Web `Response` from parallel header arrays when no multi-value
 * header (`Set-Cookie` / array) is present.
 */
function buildResponse(
  method: string,
  record: OutgoingResponse,
  stream: ReadableStream<Uint8Array> | undefined
): Response {
  const status = record.status;

  if (status < 200) {
    throw new RangeError(`Cannot build Response with 1xx status ${String(status)}`);
  }

  const suppressBody = isBodylessResponse(method, status);

  if (
    suppressBody &&
    method === 'HEAD' &&
    status !== 204 &&
    status !== 304 &&
    !record.hasHeader('Content-Length')
  ) {
    const length = record.contentLength();
    if (length !== undefined) {
      record.set('Content-Length', String(length));
    }
  }

  const body = suppressBody ? null : (stream ?? (record.body as BodyInit | null));
  const extraCount = record.extraHeaderCount();
  const contentType = record.contentType;

  // Hot path: nothing but the body method's content type.
  if (extraCount === 0) {
    if (status === 200) {
      if (contentType === JSON_CONTENT_TYPE) return new Response(body, STATIC_JSON_200_INIT);
      if (contentType === TEXT_CONTENT_TYPE) return new Response(body, STATIC_TEXT_200_INIT);
      if (contentType === HTML_CONTENT_TYPE) return new Response(body, STATIC_HTML_200_INIT);
    }
    if (contentType === undefined) {
      return status === 204 ? new Response(null, STATIC_204_INIT) : new Response(body, { status });
    }
    return new Response(body, { status, headers: { 'Content-Type': contentType } });
  }

  const names = record.extraHeaderNames();
  const values = record.extraHeaderValues();

  if (!record.hasMultiHeaders()) {
    const headerRecord: Record<string, string> = {};
    for (let i = 0; i < extraCount; i++) {
      const name = names[i];
      const value = values[i];
      if (name !== undefined && value !== undefined) headerRecord[name] = value;
    }
    if (contentType !== undefined && !record.hasExplicitContentType()) {
      headerRecord['Content-Type'] = contentType;
    }
    return new Response(body, { status, headers: headerRecord });
  }

  const headers = new Headers();
  for (let i = 0; i < extraCount; i++) {
    const name = names[i];
    const value = values[i];
    if (name !== undefined && value !== undefined) {
      headers.append(name, value);
    }
  }
  if (contentType !== undefined && !record.hasExplicitContentType()) {
    headers.set('Content-Type', contentType);
  }

  return new Response(body, {
    status,
    headers,
  });
}

/**
 * Build a framework-generated JSON error response with a Content-Type that is
 * uniform across every adapter (F-05).
 *
 * @remarks
 * The Web adapters (Bun/Deno/Edge) and the serverless engine construct their
 * `404`/`500`/`504` responses through this single helper so the media type
 * cannot drift per adapter. The body shape is `{ error: <message> }`, matching
 * the adapters' existing error payloads.
 *
 * @param status - The HTTP status code.
 * @param message - The human-readable error message placed under `error`.
 * @returns A Web `Response` with `Content-Type: application/json`.
 */
export function jsonErrorResponse(status: number, message: string): Response {
  if (status === 404 && message === 'Not Found') {
    return new Response(STATIC_JSON_404_BODY, STATIC_JSON_404_INIT);
  }
  return new Response(JSON.stringify({ error: message }), staticJsonInit(status));
}
