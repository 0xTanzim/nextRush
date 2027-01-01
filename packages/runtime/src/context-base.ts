import { HttpError } from '@nextrush/errors';
import {
  DISPATCH_SETTLED_SYNC,
  INGRESS_TIME_KEY,
  STREAM_OBSERVER_KEY,
  TELEMETRY_CARRIER_KEY,
  TIMED_OUT_KEY,
} from '@nextrush/stage-meta';
import type {
  BodySource,
  ContextState,
  CookieCapability,
  HttpMethod,
  RouteParams,
} from '@nextrush/types';
import { UNINITIALIZED_COOKIES } from './capabilities';
import { NULL_PROTO } from './null-proto';
import { readContextBody } from './response-state';

export const CTX_BODYLESS_METHOD = 1 << 0;
export const CTX_SETTLED_SYNC = 1 << 1;
export const CTX_HAS_QUERY = 1 << 2;
export const CTX_BODY_CONSUMED = 1 << 3;
export const CTX_HAS_TELEMETRY = 1 << 4;
export const CTX_TIMED_OUT = 1 << 5;
export const CTX_ROUTE_MISS_404 = 1 << 6;

export const EMPTY_PARAMS: RouteParams = Object.freeze(Object.create(NULL_PROTO)) as RouteParams;
export const RESOLVED_NEXT: Promise<void> = /* @__PURE__ */ Promise.resolve();

export class ContextCold {
  bodySource: BodySource | undefined = undefined;
  declare cachedIp: string | undefined;
  declare cookies: CookieCapability | undefined;
  declare state: ContextState | undefined;
  declare raw: unknown;
  declare originalPath: string | undefined;
  declare canonicalValuePath: string | undefined;
  declare canonicalForPath: string | undefined;
  declare guardCache: unknown;
  declare telCarrier: unknown;
  declare telStreamObs: unknown;
  ingressMs = -1;
}

export abstract class AbstractContextBase<TCold extends ContextCold = ContextCold> {
  declare protected _resFlags: number;
  declare protected readonly _method: HttpMethod;
  declare path: string;
  declare protected _status: number;
  declare params: RouteParams;
  declare body: unknown;
  declare protected _next: (() => Promise<void>) | null;
  declare protected _contentLength: number;
  declare protected _cold: TCold | undefined;
  /** @internal */
  declare _publishedCanonicalPath: string | undefined;

  protected constructor(
    method: HttpMethod,
    path: string,
    flags: number,
    contentLength: number
  ) {
    this._resFlags = flags;
    this._method = method;
    this.path = path;
    this._status = 200;
    this.params = EMPTY_PARAMS;
    this.body = undefined;
    this._next = null;
    this._contentLength = contentLength;
    this._cold = undefined;
    this._publishedCanonicalPath = undefined;
  }

  protected abstract _createCold(): TCold;

  protected _ensureCold(): TCold {
    return (this._cold ??= this._createCold());
  }

  private _setFlag(bit: number, value: unknown): void {
    this._resFlags = value ? this._resFlags | bit : this._resFlags & ~bit;
  }

  get method(): HttpMethod {
    return this._method;
  }

  get status(): number {
    return this._status;
  }

  set status(value: number) {
    this._status = value;
  }

  /** @internal */
  get _routeMiss404(): boolean {
    return (this._resFlags & CTX_ROUTE_MISS_404) !== 0;
  }

  set _routeMiss404(value: boolean) {
    this._setFlag(CTX_ROUTE_MISS_404, value);
  }

  private _setCold(key: 0 | 1 | 2, value: unknown): void {
    const cold = value !== undefined ? this._ensureCold() : this._cold;
    if (cold === undefined) return;
    if (key === 0) cold.canonicalValuePath = value as string | undefined;
    else if (key === 1) cold.canonicalForPath = value as string | undefined;
    else cold.guardCache = value;
  }

  /** @internal */
  get _canonicalValuePath(): string | undefined {
    return this._cold?.canonicalValuePath;
  }

  set _canonicalValuePath(value: string | undefined) {
    this._setCold(0, value);
  }

  /** @internal */
  get _canonicalForPath(): string | undefined {
    return this._cold?.canonicalForPath;
  }

  set _canonicalForPath(value: string | undefined) {
    this._setCold(1, value);
  }

  /** @internal */
  get _guardCache(): unknown {
    return this._cold?.guardCache;
  }

  set _guardCache(value: unknown) {
    this._setCold(2, value);
  }

  /** @internal */
  get [DISPATCH_SETTLED_SYNC](): boolean | undefined {
    return (this._resFlags & CTX_SETTLED_SYNC) !== 0 ? true : undefined;
  }

  set [DISPATCH_SETTLED_SYNC](value: boolean | undefined) {
    this._setFlag(CTX_SETTLED_SYNC, value);
  }

  /** @internal */
  get _telActive(): boolean {
    return (this._resFlags & CTX_HAS_TELEMETRY) !== 0;
  }

  private _setTel(key: 'telCarrier' | 'telStreamObs' | 'ingressMs', value: unknown): void {
    this._resFlags |= CTX_HAS_TELEMETRY;
    this._ensureCold()[key] = value as never;
  }

  get [TELEMETRY_CARRIER_KEY](): unknown {
    return this._telActive ? this._cold?.telCarrier : undefined;
  }

  set [TELEMETRY_CARRIER_KEY](value: unknown) {
    this._setTel('telCarrier', value);
  }

  get [STREAM_OBSERVER_KEY](): unknown {
    return this._telActive ? this._cold?.telStreamObs : undefined;
  }

  set [STREAM_OBSERVER_KEY](value: unknown) {
    this._setTel('telStreamObs', value);
  }

  get [INGRESS_TIME_KEY](): number | undefined {
    const ms = this._telActive ? (this._cold?.ingressMs ?? -1) : -1;
    return ms >= 0 ? ms : undefined;
  }

  set [INGRESS_TIME_KEY](value: number | undefined) {
    this._setTel('ingressMs', value ?? -1);
  }

  /** @internal */
  get [TIMED_OUT_KEY](): boolean | undefined {
    return (this._resFlags & CTX_TIMED_OUT) !== 0 ? true : undefined;
  }

  set [TIMED_OUT_KEY](value: boolean | undefined) {
    this._setFlag(CTX_TIMED_OUT, value);
  }

  _peekState(): ContextState | undefined {
    return this._cold?.state;
  }

  get cookies(): CookieCapability {
    return this._cold?.cookies ?? UNINITIALIZED_COOKIES;
  }

  set cookies(value: CookieCapability) {
    this._ensureCold().cookies = value;
  }

  get state(): ContextState {
    return (this._ensureCold().state ??= {});
  }

  set state(value: ContextState) {
    this._ensureCold().state = value;
  }

  get originalPath(): string {
    return this._cold?.originalPath ?? this.path;
  }

  set originalPath(value: string) {
    this._ensureCold().originalPath = value;
  }

  /** @internal */
  setNext(fn: () => Promise<void>): void {
    this._next = fn;
  }

  next(): Promise<void> {
    return this._next ? this._next() : RESOLVED_NEXT;
  }

  toJSON(): Record<string, unknown> {
    return {
      method: this._method,
      path: this.path,
      params: this.params,
      status: this.status,
    };
  }

  throw(status: number, message?: string): never {
    throw new HttpError(status, message);
  }

  assert(condition: unknown, status: number, message?: string): asserts condition {
    if (!condition) this.throw(status, message);
  }

  readBody<T = unknown>(): Promise<T> {
    return readContextBody<T>(this);
  }
}
