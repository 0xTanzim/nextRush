import {
  HeaderValidationError,
  HttpError,
  getHttpStatusMessage,
  toErrorEnvelope,
} from '@nextrush/errors';
import { assertHeaderSafe as assertHeaderSafeCodec } from '@nextrush/http-codec/http';
import { BODY_READER } from '@nextrush/http-codec/symbols';
import { isNodeReadable, utf8ByteLength } from '@nextrush/http-codec/text';
import type {
  BodyReaderCarrier,
  NextRushErrorEnvelope,
  ResponseBody,
  ResponseHeaders,
  ResponseOptions,
} from '@nextrush/types';
import { serializeJson } from './serialize-json';

export type OutgoingBody = string | Uint8Array | null;
export type ResponseStateBody = OutgoingBody;
export type OutgoingHeaderEntry = readonly [name: string, value: string];
export type ResponseStateHeaderEntry = OutgoingHeaderEntry;

type MutableHeaderEntry = [name: string, value: string];

const NO_HEADERS: readonly OutgoingHeaderEntry[] = Object.freeze([]);
const NO_STRINGS: readonly string[] = Object.freeze([]);

const SET_COOKIE = 'set-cookie';
const CONTENT_LENGTH = 'content-length';
const CONTENT_TYPE = 'content-type';
const LOWERCASE_C = 0x63;
const LOWERCASE_S = 0x73;

const HL_CONTENT_LENGTH = 1 << 0;
const HL_CONTENT_TYPE = 1 << 1;
const HL_MULTI = 1 << 2;
const HL_SET_COOKIE = 1 << 3;

const F_COMMITTED = 1 << 0;
const F_FLUSHED = 1 << 1;
const F_FLUSHING = 1 << 2;
const F_SINGLE_CONTENT_LENGTH = 1 << 3;
const F_SECOND_CONTENT_LENGTH = 1 << 4;

const MIN_STATUS = 200;
const MAX_STATUS = 599;

const UTF8_ENCODER = new TextEncoder();

export const JSON_CONTENT_TYPE = 'application/json';
export const TEXT_CONTENT_TYPE = 'text/plain;charset=UTF-8';
export const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';
const BINARY_CONTENT_TYPE = 'application/octet-stream';

export const STATIC_JSON_404_BODY =
  '{"schema":"nextrush.error.v1","error":"HttpError","message":"Not Found","code":"NOT_FOUND","status":404}';

export const SERVICE_UNAVAILABLE_JSON =
  '{"schema":"nextrush.error.v1","error":"HttpError","code":"SERVICE_UNAVAILABLE","message":"Service Unavailable","status":503}';

export const LAST_RESORT_ERROR_STATUS = 400;

export function unansweredErrorBody(status: number): NextRushErrorEnvelope {
  return toErrorEnvelope(new HttpError(status, getHttpStatusMessage(status), { expose: true }));
}

const createHeaderValidationError = (_kind: 'field' | 'value', message: string): Error =>
  new HeaderValidationError(message);

export function assertHeaderSafe(field: string, value: string | number | string[]): void {
  assertHeaderSafeCodec(field, value, createHeaderValidationError);
}

export function isBodylessResponse(method: string, status: number): boolean {
  return method === 'HEAD' || status === 204 || status === 304 || (status >= 100 && status < 200);
}

const warnedOwners = new WeakSet<object>();
let warnedDefault = false;

export function warnDiscardedWriteOnce(field: string, owner?: unknown): void {
  if ((typeof owner === 'object' && owner !== null) || typeof owner === 'function') {
    if (warnedOwners.has(owner)) return;
    warnedOwners.add(owner);
  } else {
    if (warnedDefault) return;
    warnedDefault = true;
  }
  console.warn(
    `[@nextrush/runtime] discarding '${field}': response already flushed; guard on ctx.responded.`
  );
}

export function sameHeaderName(left: string, right: string): boolean {
  if (left === right) return true;
  let i = left.length;
  if (i !== right.length) return false;
  while (i--) {
    const a = left.charCodeAt(i);
    const b = right.charCodeAt(i);
    if (a !== b && ((a ^ b) !== 0x20 || (((a | 0x20) - 0x61) >>> 0) >= 26)) return false;
  }
  return true;
}

export function isHeaderField(field: string, expected: string, firstLower: number): boolean {
  return (
    field.length === expected.length &&
    (field.charCodeAt(0) | 0x20) === firstLower &&
    sameHeaderName(field, expected)
  );
}

export function specialHeaderMask(field: string): number {
  const f0 = field.charCodeAt(0) | 0x20;
  if (f0 === LOWERCASE_C) {
    if (field.length === 14 && sameHeaderName(field, CONTENT_LENGTH)) return HL_CONTENT_LENGTH;
    if (field.length === 12 && sameHeaderName(field, CONTENT_TYPE)) return HL_CONTENT_TYPE;
  } else if (f0 === LOWERCASE_S && field.length === 10 && sameHeaderName(field, SET_COOKIE)) {
    return HL_SET_COOKIE;
  }
  return 0;
}

function isContentTypeField(field: string): boolean {
  return isHeaderField(field, CONTENT_TYPE, LOWERCASE_C);
}

export class HeaderList {
  private _names: string[] = [];
  private _values: string[] = [];
  private _flags = 0;

  get count(): number {
    return this._names.length;
  }

  get hasMultiValues(): boolean {
    return (this._flags & HL_MULTI) !== 0;
  }

  get hasExplicitContentType(): boolean {
    return (this._flags & HL_CONTENT_TYPE) !== 0;
  }

  rawNames(): readonly string[] {
    return this._names;
  }

  rawValues(): readonly string[] {
    return this._values;
  }

  set(field: string, value: string | string[]): void {
    const special = specialHeaderMask(field);
    if (Array.isArray(value)) {
      this.remove(field);
      if (value.length > 0) {
        this._flags |= special & (HL_CONTENT_LENGTH | HL_CONTENT_TYPE);
        if (value.length > 1 || (special & HL_SET_COOKIE) !== 0) {
          this._flags |= HL_MULTI;
        }
        for (const item of value) {
          this._append(field, item);
        }
      }
      return;
    }

    this._flags |= special & (HL_CONTENT_LENGTH | HL_CONTENT_TYPE);
    if (field.length === 9 && field === '__proto__') this._flags |= HL_MULTI;

    if ((special & HL_SET_COOKIE) !== 0) {
      this._flags |= HL_MULTI;
      this._append(field, value);
      return;
    }

    const names = this._names;
    const values = this._values;
    const idx = this.firstIndex(field);
    if (idx !== -1) {
      names[idx] = field;
      values[idx] = value;
      return;
    }
    names.push(field);
    values.push(value);
  }

  append(field: string, value: string): void {
    const special = specialHeaderMask(field);
    this._flags |= special & (HL_CONTENT_LENGTH | HL_CONTENT_TYPE);
    if (field.length === 9 && field === '__proto__') this._flags |= HL_MULTI;
    const idx = this.firstIndex(field);
    if (idx !== -1 || (special & HL_SET_COOKIE) !== 0) {
      this._flags |= HL_MULTI;
    }
    this._names.push(idx !== -1 ? this._names[idx]! : field);
    this._values.push(value);
  }

  removeContentLength(): void {
    if ((this._flags & HL_CONTENT_LENGTH) === 0) return;
    this.remove(CONTENT_LENGTH);
  }

  remove(field: string): void {
    const names = this._names;
    const len = names.length;
    if (len === 0) return;

    const values = this._values;
    const hadMulti = (this._flags & HL_MULTI) !== 0;
    let seen: Set<string> | undefined;
    let writeIdx = 0;
    let newFlags = 0;
    for (let i = 0; i < len; i++) {
      const name = names[i];
      const val = values[i];
      if (name === undefined || val === undefined || sameHeaderName(name, field)) {
        continue;
      }
      names[writeIdx] = name;
      values[writeIdx] = val;
      writeIdx += 1;
      const special = specialHeaderMask(name);
      newFlags |= special & (HL_CONTENT_LENGTH | HL_CONTENT_TYPE);
      if ((newFlags & HL_MULTI) === 0) {
        if ((special & HL_SET_COOKIE) !== 0 || (name.length === 9 && name === '__proto__')) {
          newFlags |= HL_MULTI;
        } else if (hadMulti) {
          const lower = name.toLowerCase();
          seen ??= new Set<string>();
          if (seen.has(lower)) newFlags |= HL_MULTI;
          else seen.add(lower);
        }
      }
    }
    names.length = writeIdx;
    values.length = writeIdx;
    this._flags = newFlags;
  }

  get(field: string): string | undefined {
    const idx = this.firstIndex(field);
    return idx === -1 ? undefined : this._values[idx];
  }

  has(field: string): boolean {
    return this.firstIndex(field) !== -1;
  }

  getAll(field: string): string[] {
    const names = this._names;
    const len = names.length;
    if (len === 0) return [];
    const values = this._values;
    const out: string[] = [];
    for (let i = 0; i < len; i++) {
      const name = names[i];
      const val = values[i];
      if (name !== undefined && val !== undefined && sameHeaderName(name, field)) out.push(val);
    }
    return out;
  }

  entries(): readonly OutgoingHeaderEntry[] | undefined {
    const names = this._names;
    const len = names.length;
    if (len === 0) return undefined;
    const values = this._values;
    const out: MutableHeaderEntry[] = [];
    for (let i = 0; i < len; i++) {
      const name = names[i];
      const val = values[i];
      if (name !== undefined && val !== undefined) out.push([name, val]);
    }
    return out.length === 0 ? undefined : out;
  }

  private firstIndex(field: string): number {
    const names = this._names;
    for (let i = 0; i < names.length; i++) {
      const existing = names[i];
      if (existing !== undefined && sameHeaderName(existing, field)) return i;
    }
    return -1;
  }

  private _append(field: string, value: string): void {
    const idx = this.firstIndex(field);
    this._names.push(idx !== -1 ? this._names[idx]! : field);
    this._values.push(value);
  }
}

export class ResponseState {
  status = 200;

  private _flags = 0;
  private _contentType: string | undefined;
  private _n0: string | undefined;
  private _v0: string | undefined;
  private _n1: string | undefined;
  private _v1: string | undefined;
  private _headers: HeaderList | undefined;
  private _body: OutgoingBody = null;
  private _bodyBytes: Uint8Array | undefined;
  private _bodyCopies = 0;

  get committed(): boolean {
    return (this._flags & F_COMMITTED) !== 0;
  }

  get flushed(): boolean {
    return (this._flags & F_FLUSHED) !== 0;
  }

  get flushing(): boolean {
    return (this._flags & F_FLUSHING) !== 0;
  }

  get body(): OutgoingBody {
    return this._body;
  }

  get bodyCopies(): number {
    return this._bodyCopies;
  }

  get contentType(): string | undefined {
    return this._contentType;
  }

  get singleHeaderName(): string | undefined {
    return this._headers === undefined ? this._n0 : undefined;
  }

  get singleHeaderValue(): string | undefined {
    return this._headers === undefined ? this._v0 : undefined;
  }

  get secondHeaderName(): string | undefined {
    return this._headers === undefined ? this._n1 : undefined;
  }

  get secondHeaderValue(): string | undefined {
    return this._headers === undefined ? this._v1 : undefined;
  }

  isBodyless(method: string): boolean {
    return isBodylessResponse(method, this.status);
  }

  private _clearSingle(): void {
    this._n0 = this._n1;
    this._v0 = this._v1;
    this._n1 = this._v1 = undefined;
    const f = this._flags;
    this._flags =
      (f & F_SECOND_CONTENT_LENGTH) !== 0
        ? (f | F_SINGLE_CONTENT_LENGTH) & ~F_SECOND_CONTENT_LENGTH
        : f & ~(F_SINGLE_CONTENT_LENGTH | F_SECOND_CONTENT_LENGTH);
  }

  private _promoteSingle(): HeaderList {
    let list = this._headers;
    if (list !== undefined) return list;
    list = new HeaderList();
    if (this._n0 !== undefined) {
      list.set(this._n0, this._v0!);
      if (this._n1 !== undefined) list.set(this._n1, this._v1!);
      this._n0 = this._v0 = this._n1 = this._v1 = undefined;
      this._flags &= ~(F_SINGLE_CONTENT_LENGTH | F_SECOND_CONTENT_LENGTH);
    }
    return (this._headers = list);
  }

  private _writeScalar(field: string, strVal: string): void {
    if (isContentTypeField(field)) {
      this._contentType = strVal;
      return;
    }
    if (this._headers === undefined) {
      const special = specialHeaderMask(field);
      if ((special & HL_SET_COOKIE) === 0 && field !== '__proto__') {
        const isCl = (special & HL_CONTENT_LENGTH) !== 0;
        if (this._n0 === undefined || sameHeaderName(this._n0, field)) {
          this._n0 = field;
          this._v0 = strVal;
          this._flags = isCl
            ? this._flags | F_SINGLE_CONTENT_LENGTH
            : this._flags & ~F_SINGLE_CONTENT_LENGTH;
          return;
        }
        if (this._n1 === undefined || sameHeaderName(this._n1, field)) {
          this._n1 = field;
          this._v1 = strVal;
          this._flags = isCl
            ? this._flags | F_SECOND_CONTENT_LENGTH
            : this._flags & ~F_SECOND_CONTENT_LENGTH;
          return;
        }
      }
    }
    this._promoteSingle().set(field, strVal);
  }

  setBody(body: OutgoingBody, contentType?: string): boolean {
    if ((this._flags & F_FLUSHED) !== 0) {
      warnDiscardedWriteOnce('body');
      return false;
    }

    this._body = body;
    this._bodyBytes = undefined;
    if ((this._flags & F_COMMITTED) !== 0) this._bodyCopies += 1;
    if ((this._flags & F_SINGLE_CONTENT_LENGTH) !== 0) this._clearSingle();
    else if ((this._flags & F_SECOND_CONTENT_LENGTH) !== 0) {
      this._n1 = this._v1 = undefined;
      this._flags &= ~F_SECOND_CONTENT_LENGTH;
    } else this._headers?.removeContentLength();
    if (contentType !== undefined && this._contentType === undefined) this._contentType = contentType;
    this._flags |= F_COMMITTED;
    return true;
  }

  commit(): void {
    if ((this._flags & F_FLUSHED) === 0) this._flags |= F_COMMITTED;
  }

  set(field: string, value: string | number | string[]): boolean {
    assertHeaderSafe(field, value);
    if ((this._flags & F_FLUSHED) !== 0) {
      warnDiscardedWriteOnce(field);
      return false;
    }
    if (Array.isArray(value)) {
      if (isContentTypeField(field)) this._contentType = value.join(', ');
      else this._promoteSingle().set(field, value);
      return true;
    }
    this._writeScalar(field, typeof value === 'number' ? String(value) : value);
    return true;
  }

  append(field: string, value: string | number): boolean {
    assertHeaderSafe(field, value);
    if ((this._flags & F_FLUSHED) !== 0) {
      warnDiscardedWriteOnce(field);
      return false;
    }
    const strVal = typeof value === 'number' ? String(value) : value;
    if (isContentTypeField(field)) {
      this._contentType =
        this._contentType === undefined ? strVal : `${this._contentType}, ${strVal}`;
      return true;
    }
    if (this._headers === undefined && this._n0 === undefined) {
      this._writeScalar(field, strVal);
      return true;
    }
    this._promoteSingle().append(field, strVal);
    return true;
  }

  setTrustedContentLength(value: string): void {
    if ((this._flags & F_FLUSHED) !== 0) return;
    this._writeScalar(CONTENT_LENGTH, value);
  }

  setTrustedBatch(names: readonly string[], values: readonly string[]): void {
    if ((this._flags & F_FLUSHED) !== 0) return;
    for (let i = 0; i < names.length; i++) this._writeScalar(names[i]!, values[i]!);
  }

  get(field: string): string | undefined {
    if (isContentTypeField(field)) return this._contentType;
    if (this._headers !== undefined) return this._headers.get(field);
    if (this._n0 !== undefined) {
      if (sameHeaderName(this._n0, field)) return this._v0;
      if (this._n1 !== undefined && sameHeaderName(this._n1, field)) return this._v1;
    }
    return undefined;
  }

  getHeader(field: string): string | undefined {
    return this.get(field);
  }

  getAll(field: string): string[] {
    if (isContentTypeField(field)) return this._contentType !== undefined ? [this._contentType] : [];
    if (this._headers !== undefined) return this._headers.getAll(field);
    const v = this.get(field);
    return v !== undefined ? [v] : [];
  }

  has(field: string): boolean {
    return this.get(field) !== undefined;
  }

  hasHeader(field: string): boolean {
    return this.get(field) !== undefined;
  }

  delete(field: string): boolean {
    if ((this._flags & F_FLUSHED) !== 0) return false;
    if (isContentTypeField(field)) {
      this._contentType = undefined;
    } else if (this._headers !== undefined) {
      this._headers.remove(field);
    } else if (this._n0 !== undefined) {
      if (sameHeaderName(this._n0, field)) this._clearSingle();
      else if (this._n1 !== undefined && sameHeaderName(this._n1, field)) {
        this._n1 = this._v1 = undefined;
        this._flags &= ~F_SECOND_CONTENT_LENGTH;
      }
    }
    return true;
  }

  removeHeader(field: string): boolean {
    return this.delete(field);
  }

  getSetCookie(): string[] {
    return this._headers?.getAll(SET_COOKIE) ?? [];
  }

  snapshotHeaders(): Record<string, string> {
    const out = Object.create(null) as Record<string, string>;
    if (this._contentType) out[CONTENT_TYPE] = this._contentType;
    if (this._headers !== undefined) {
      const names = this._headers.rawNames();
      const values = this._headers.rawValues();
      for (let i = 0; i < names.length; i++) {
        const key = names[i]!.toLowerCase();
        out[key] = out[key] === undefined ? values[i]! : `${out[key]}, ${values[i]!}`;
      }
    } else if (this._n0 !== undefined) {
      out[this._n0.toLowerCase()] = this._v0!;
      if (this._n1 !== undefined) out[this._n1.toLowerCase()] = this._v1!;
    }
    return out;
  }

  extraHeaders(): readonly OutgoingHeaderEntry[] {
    if (this._headers !== undefined) return this._headers.entries() ?? NO_HEADERS;
    if (this._n0 === undefined) return NO_HEADERS;
    return this._n1 !== undefined
      ? [
          [this._n0, this._v0!],
          [this._n1, this._v1!],
        ]
      : [[this._n0, this._v0!]];
  }

  contentLength(): number | undefined {
    if (this._body === null) return undefined;
    return this.bodyBytes()?.byteLength;
  }

  bodyBytes(): Uint8Array | undefined {
    const body = this._body;
    if (body === null) return undefined;
    if (typeof body !== 'string') return body;
    return (this._bodyBytes ??= UTF8_ENCODER.encode(body));
  }

  hasExtraHeaders(): boolean {
    return this._headers !== undefined ? this._headers.count > 0 : this._n0 !== undefined;
  }

  extraHeaderCount(): number {
    if (this._headers !== undefined) return this._headers.count;
    return this._n0 === undefined ? 0 : this._n1 === undefined ? 1 : 2;
  }

  extraHeaderNames(): readonly string[] {
    if (this._headers !== undefined) return this._headers.rawNames();
    return this._n0 === undefined ? NO_STRINGS : this._n1 !== undefined ? [this._n0, this._n1] : [this._n0];
  }

  extraHeaderValues(): readonly string[] {
    if (this._headers !== undefined) return this._headers.rawValues();
    return this._v0 === undefined ? NO_STRINGS : this._n1 !== undefined ? [this._v0, this._v1!] : [this._v0];
  }

  hasMultiHeaders(): boolean {
    return this._headers?.hasMultiValues ?? false;
  }

  hasExplicitContentType(): boolean {
    return this._headers?.hasExplicitContentType ?? false;
  }

  enterFlush(): boolean {
    if ((this._flags & F_FLUSHED) !== 0) return false;
    this._flags |= F_FLUSHING;
    return true;
  }

  finishFlush(succeeded: boolean): void {
    this._flags = succeeded
      ? (this._flags & ~F_FLUSHING) | F_FLUSHED
      : this._flags & ~F_FLUSHING;
  }

  flush(write: (record: ResponseState) => void): boolean {
    if (!this.enterFlush()) return false;

    let succeeded = false;
    try {
      write(this);
      succeeded = true;
    } finally {
      this.finishFlush(succeeded);
    }
    return true;
  }
}

export { ResponseState as OutgoingResponse };

export interface HeaderWriter {
  set(field: string, value: string | number | string[]): void;
}

export interface StatusResponseTarget extends HeaderWriter {
  readonly responded: boolean;
  status: number;
}

export interface ResolvedResponseArgs {
  readonly status: number;
  readonly headers: ResponseHeaders | undefined;
}

export function assertResponseStatus(status: number, helper: string): void {
  if (
    typeof status !== 'number' ||
    !Number.isInteger(status) ||
    status < MIN_STATUS ||
    status > MAX_STATUS
  ) {
    // ax-allow: web-spec
    throw new RangeError(`ctx.${helper}() invalid status ${String(status)} (200-599)`);
  }
}

export function applyResponseHeaders(
  target: HeaderWriter,
  headers: ResponseHeaders | undefined
): void {
  if (headers === undefined) return;

  const fields = Object.keys(headers);
  for (const field of fields) {
    if (isHeaderField(field, CONTENT_LENGTH, LOWERCASE_C)) {
      // ax-allow: web-spec
      throw new TypeError(`Cannot set ${field}: Content-Length is derived by framework`);
    }
  }
  for (const field of fields) {
    const value = headers[field];
    if (value !== undefined) target.set(field, value);
  }
}

export function resolveResponseArgs(
  arg: number | ResponseOptions | undefined,
  fallback: number,
  helper: 'json' | 'send' | 'html'
): ResolvedResponseArgs {
  const value: unknown = arg;
  if (value === undefined) return { status: fallback, headers: undefined };

  let status: number | undefined;
  let headers: ResponseHeaders | undefined;
  if (typeof value === 'number') {
    status = value;
  } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const options = value as ResponseOptions;
    status = options.status;
    headers = options.headers;
  } else {
    // ax-allow: web-spec
    throw new TypeError(`ctx.${helper}() expected status or options object`);
  }
  if (status === undefined) return { status: fallback, headers };
  assertResponseStatus(status, helper);
  return { status, headers };
}

export function applyStatusOrOptions(
  target: StatusResponseTarget,
  statusOrOptions: number | ResponseOptions | undefined,
  method: 'json' | 'send' | 'html'
): boolean {
  if (target.responded) return false;
  if (statusOrOptions === undefined) return true;
  if (typeof statusOrOptions === 'number') {
    assertResponseStatus(statusOrOptions, method);
    target.status = statusOrOptions;
    return true;
  }
  const resolved = resolveResponseArgs(statusOrOptions, target.status, method);
  applyResponseHeaders(target, resolved.headers);
  target.status = resolved.status;
  return true;
}

export function readContextBody<T = unknown>(
  ctx: BodyReaderCarrier & { readonly body: unknown }
): Promise<T> {
  const reader = ctx[BODY_READER];
  if (reader === undefined) return Promise.resolve(ctx.body as T);
  return reader.read<T>();
}

export interface PreparedBody {
  body: BodyInit | null;
  contentType?: string;
  contentLength?: number;
}

function nodeStreamToWebStream(stream: AsyncIterable<unknown>): ReadableStream<Uint8Array> {
  const iterator = stream[Symbol.asyncIterator]() as AsyncIterator<unknown, undefined>;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await iterator.next();
        if (done) {
          controller.close();
          return;
        }
        controller.enqueue(
          value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBufferLike)
        );
      } catch (err) {
        controller.error(err);
      }
    },
    async cancel() {
      if (typeof iterator.return === 'function') {
        await iterator.return();
      }
    },
  });
}

export function prepareBody(data: ResponseBody, hasContentType: boolean): PreparedBody {
  if (data === null || data === undefined) {
    return { body: null };
  }

  if (typeof data === 'string') {
    return { body: data, contentType: hasContentType ? undefined : TEXT_CONTENT_TYPE };
  }

  const binCt = hasContentType ? undefined : BINARY_CONTENT_TYPE;

  if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    return {
      body: bytes as unknown as BodyInit,
      contentType: binCt,
      contentLength: bytes.byteLength,
    };
  }

  if (data instanceof ReadableStream || isNodeReadable(data)) {
    return {
      body: (data instanceof ReadableStream
        ? data
        : nodeStreamToWebStream(data)) as ReadableStream<Uint8Array>,
      contentType: binCt,
    };
  }

  if (typeof data === 'object') {
    return { body: serializeJson(data), contentType: JSON_CONTENT_TYPE };
  }

  return { body: String(data), contentType: TEXT_CONTENT_TYPE };
}

export function measureBodyLength(body: BodyInit | null): number | undefined {
  if (typeof body === 'string') return utf8ByteLength(body);
  if (body instanceof Uint8Array || body instanceof ArrayBuffer) return body.byteLength;
  return undefined;
}

export function commitRecordBody(
  record: ResponseState,
  body: string | null,
  contentType: string,
  status: number
): void {
  if (record.committed) return;
  record.status = status;
  record.setBody(body, contentType);
}

export function writeSendResponse(
  method: string,
  record: ResponseState,
  data: ResponseBody,
  status: number
): ReadableStream<Uint8Array> | undefined {
  if (record.committed) return undefined;

  const prepared = prepareBody(data, record.hasHeader('Content-Type'));
  record.status = status;
  const b = prepared.body;

  if (typeof b === 'object' && b !== null && 'getReader' in b) {
    if (isBodylessResponse(method, status)) {
      void (b as ReadableStream<Uint8Array>).cancel().catch((): undefined => undefined);
      record.setBody(null);
      return undefined;
    }
    if (prepared.contentType !== undefined) record.set('Content-Type', prepared.contentType);
    record.commit();
    return b as ReadableStream<Uint8Array>;
  }

  record.setBody(
    b === null || typeof b === 'string' || b instanceof Uint8Array
      ? b
      : b instanceof ArrayBuffer
        ? new Uint8Array(b)
        : null,
    prepared.contentType
  );
  if (prepared.contentLength !== undefined) {
    record.setTrustedContentLength(String(prepared.contentLength));
  }
  return undefined;
}

export function writeRedirectResponse(record: ResponseState, url: string, status: number): void {
  if (record.committed) return;
  record.status = status;
  record.set('Location', url);
  record.setBody(`Redirecting to ${url}`, TEXT_CONTENT_TYPE);
}
