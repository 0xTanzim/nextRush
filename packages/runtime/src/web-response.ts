import { HttpError, toErrorEnvelope } from '@nextrush/errors';
import type { ResponseBody } from '@nextrush/types';
import {
  commitRecordBody,
  HTML_CONTENT_TYPE,
  isBodylessResponse,
  isHeaderField,
  JSON_CONTENT_TYPE,
  LAST_RESORT_ERROR_STATUS,
  ResponseState,
  SERVICE_UNAVAILABLE_JSON,
  STATIC_JSON_404_BODY,
  TEXT_CONTENT_TYPE,
  unansweredErrorBody,
  writeRedirectResponse,
  writeSendResponse,
} from './response-state';
import { serializeJson } from './serialize-json';

const CT = [JSON_CONTENT_TYPE, TEXT_CONTENT_TYPE, HTML_CONTENT_TYPE] as const;
const IS_BUN = 'Bun' in globalThis;
const _headersByKind: HeadersInit[] = [];
const _initByStatusKind: ResponseInit[] = [];
const STATIC_204_INIT: ResponseInit = Object.freeze({ status: 204 });
const STATIC_304_INIT: ResponseInit = Object.freeze({ status: 304 });
const BINARY_INIT_CACHE = new Map<string, ResponseInit>();
const BINARY_INIT_CACHE_CAP = 64;
let webServiceUnavailableInit: ResponseInit | undefined;

function getBinaryResponseInit(status: number, contentType: string, contentLength: string): ResponseInit {
  const key = `${String(status)}\0${contentType}\0${contentLength}`;
  const cached = BINARY_INIT_CACHE.get(key);
  if (cached !== undefined) return cached;
  const headers: HeadersInit = IS_BUN
    ? new Headers({ 'Content-Type': contentType, 'Content-Length': contentLength })
    : Object.freeze({ 'Content-Type': contentType, 'Content-Length': contentLength });
  const init = Object.freeze({ status, headers });
  if (BINARY_INIT_CACHE.size >= BINARY_INIT_CACHE_CAP) {
    const oldest = BINARY_INIT_CACHE.keys().next().value;
    if (oldest !== undefined) BINARY_INIT_CACHE.delete(oldest);
  }
  BINARY_INIT_CACHE.set(key, init);
  return init;
}

function getKindHeaders(idx: number): HeadersInit {
  const existing = _headersByKind[idx];
  if (existing !== undefined) return existing;
  const contentType = CT[idx] ?? JSON_CONTENT_TYPE;
  const built: HeadersInit = IS_BUN
    ? new Headers({ 'Content-Type': contentType })
    : Object.freeze({ 'Content-Type': contentType });
  _headersByKind[idx] = built;
  return built;
}

function isCacheableStaticStatus(status: number): boolean {
  return (
    status === 200 ||
    status === 201 ||
    status === 202 ||
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 409 ||
    status === 413 ||
    status === 415 ||
    status === 422 ||
    status === 429 ||
    status === 500 ||
    status === 503
  );
}

export function staticKindInit(status: number, kind: number): ResponseInit {
  const idx = kind <= 1 ? 0 : kind - 1;
  if (isCacheableStaticStatus(status)) {
    const key = status * 4 + idx;
    const cached = _initByStatusKind[key];
    if (cached !== undefined) return cached;
    const built = Object.freeze({ status, headers: getKindHeaders(idx) });
    _initByStatusKind[key] = built;
    return built;
  }
  return Object.freeze({ status, headers: getKindHeaders(idx) });
}

export function createWebServiceUnavailableResponse(): Response {
  webServiceUnavailableInit ??= Object.freeze({
    status: 503,
    headers: Object.freeze({
      'Content-Type': JSON_CONTENT_TYPE,
      'Retry-After': '1',
    }),
  });
  return new Response(SERVICE_UNAVAILABLE_JSON, webServiceUnavailableInit);
}

export class WebResponseBuilder {
  private readonly method: string;
  private readonly _record = new ResponseState();
  private _stream?: ReadableStream<Uint8Array>;
  private _response?: Response;

  constructor(method: string) {
    this.method = method;
  }

  get record(): ResponseState {
    return this._record;
  }

  get responded(): boolean {
    return this._record.committed;
  }

  markResponded(): void {
    this._record.commit();
  }

  json(data: unknown, status: number): void {
    if (this._record.committed) return;
    commitRecordBody(this._record, serializeJson(data), JSON_CONTENT_TYPE, status);
  }

  send(data: ResponseBody, status: number): void {
    const stream = writeSendResponse(this.method, this._record, data, status);
    if (stream !== undefined) this._stream = stream;
  }

  html(content: string, status: number): void {
    commitRecordBody(this._record, content, HTML_CONTENT_TYPE, status);
  }

  redirect(url: string, status: number): void {
    writeRedirectResponse(this._record, url, status);
  }

  sendStream(source: ReadableStream<Uint8Array>, status: number): void {
    if (this._record.committed) return;
    this._record.status = status;
    this._stream = source;
    this._record.commit();
  }

  set(field: string, value: string | number | string[]): void {
    this._record.set(field, value);
  }

  getResponse(fallbackStatus: number): Response {
    const cached = this._response;
    if (cached !== undefined) return cached;

    const built = finishRecordResponse(this.method, fallbackStatus, this._record, this._stream);
    if (this._record.flushed) this._response = built;
    return built;
  }
}

export function finishRecordResponse(
  method: string,
  fallbackStatus: number,
  record: ResponseState,
  stream: ReadableStream<Uint8Array> | undefined
): Response {
  if (!record.committed) {
    record.status = fallbackStatus;
    if (fallbackStatus >= LAST_RESORT_ERROR_STATUS) {
      record.setBody(JSON.stringify(unansweredErrorBody(fallbackStatus)), JSON_CONTENT_TYPE);
    }
  }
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

function buildResponse(
  method: string,
  record: ResponseState,
  stream: ReadableStream<Uint8Array> | undefined
): Response {
  const status = record.status;

  if (status < 200) {
    // ax-allow: web-spec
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
    if (length !== undefined) record.set('Content-Length', String(length));
  }

  if (suppressBody && stream !== undefined) void stream.cancel().catch((): undefined => undefined);
  const body = suppressBody ? null : (stream ?? (record.body as BodyInit | null));
  const extraCount = record.extraHeaderCount();
  const contentType = record.contentType;

  if (extraCount === 0) {
    if (contentType !== undefined) {
      const idx = (CT as readonly string[]).indexOf(contentType);
      if (idx !== -1) return new Response(body, staticKindInit(status, idx + 1));
    }
    return contentType === undefined
      ? status === 204
        ? new Response(null, STATIC_204_INIT)
        : status === 304
          ? new Response(null, STATIC_304_INIT)
          : new Response(body, { status })
      : new Response(body, { status, headers: { 'Content-Type': contentType } });
  }

  const isMulti = record.hasMultiHeaders();
  const singleName = record.singleHeaderName;
  if (
    !isMulti &&
    extraCount === 1 &&
    singleName !== undefined &&
    contentType !== undefined &&
    !record.hasExplicitContentType() &&
    isHeaderField(singleName, 'content-length', 0x63) &&
    isCacheableStaticStatus(status)
  ) {
    return new Response(body, getBinaryResponseInit(status, contentType, record.singleHeaderValue!));
  }

  if (IS_BUN && contentType !== undefined && !record.hasExplicitContentType()) {
    const idx = (CT as readonly string[]).indexOf(contentType);
    if (idx !== -1) {
      const resp = new Response(body, staticKindInit(status, idx + 1));
      const headers = resp.headers;
      if (!isMulti && singleName !== undefined) {
        headers.set(singleName, record.singleHeaderValue!);
        if (extraCount === 2) headers.set(record.secondHeaderName!, record.secondHeaderValue!);
      } else {
        const names = record.extraHeaderNames();
        const values = record.extraHeaderValues();
        if (isMulti) {
          for (let i = 0; i < extraCount; i++) headers.append(names[i]!, values[i]!);
        } else {
          for (let i = 0; i < extraCount; i++) headers.set(names[i]!, values[i]!);
        }
      }
      return resp;
    }
  }

  if (!isMulti) {
    const headerRecord: Record<string, string> = {};
    if (extraCount === 1 && singleName !== undefined) {
      headerRecord[singleName] = record.singleHeaderValue!;
    } else if (extraCount === 2 && singleName !== undefined) {
      headerRecord[singleName] = record.singleHeaderValue!;
      headerRecord[record.secondHeaderName!] = record.secondHeaderValue!;
    } else {
      const names = record.extraHeaderNames();
      const values = record.extraHeaderValues();
      for (let i = 0; i < extraCount; i++) headerRecord[names[i]!] = values[i]!;
    }
    if (contentType !== undefined && !record.hasExplicitContentType()) {
      headerRecord['Content-Type'] = contentType;
    }
    return new Response(body, { status, headers: headerRecord });
  }

  const headers = new Headers();
  const names = record.extraHeaderNames();
  const values = record.extraHeaderValues();
  for (let i = 0; i < extraCount; i++) headers.append(names[i]!, values[i]!);
  if (contentType !== undefined && !record.hasExplicitContentType()) {
    headers.set('Content-Type', contentType);
  }
  return new Response(body, { status, headers });
}

export function jsonErrorResponse(status: number, message: string): Response {
  const init = staticKindInit(status, 0);
  if (status === 404 && message === 'Not Found') {
    return new Response(STATIC_JSON_404_BODY, init);
  }
  const error = new HttpError(status, message, { expose: true });
  return new Response(JSON.stringify(toErrorEnvelope(error)), init);
}
