import type { GuardContext, RouteContext } from './types.js';

export const EMPTY_METADATA_MAP: ReadonlyMap<string | symbol, unknown> = Object.freeze(new Map());

export class LazyGuardContext implements GuardContext {
  private readonly _ctx: RouteContext;
  private readonly _meta: ReadonlyMap<string | symbol, unknown>;

  constructor(
    ctx: RouteContext,
    metadata: ReadonlyMap<string | symbol, unknown> = EMPTY_METADATA_MAP,
  ) {
    this._ctx = ctx;
    this._meta = metadata;
  }

  get method(): string {
    return this._ctx.method;
  }

  get path(): string {
    return this._ctx.path;
  }

  get originalPath(): string | undefined {
    return this._ctx.originalPath;
  }

  get url(): string | undefined {
    return this._ctx.url;
  }

  get params(): Readonly<Record<string, string>> {
    return this._ctx.params;
  }

  get query(): Readonly<Record<string, string | readonly string[] | undefined>> {
    return this._ctx.query;
  }

  get headers(): Readonly<Record<string, string | readonly string[] | undefined>> {
    return this._ctx.headers;
  }

  get body(): unknown {
    return this._ctx.body;
  }

  get state(): Record<string, unknown> {
    return this._ctx.state;
  }

  get signal(): AbortSignal | undefined {
    return this._ctx.signal;
  }

  get raw(): unknown {
    return this._ctx.raw;
  }

  get ip(): string | undefined {
    return this._ctx.ip;
  }

  get metadata(): ReadonlyMap<string | symbol, unknown> {
    return this._meta;
  }

  get(name: string): string | undefined {
    const ctx = this._ctx;
    if (typeof ctx.get === 'function') {
      return ctx.get(name);
    }
    const v = ctx.headers[name.toLowerCase()];
    return typeof v === 'string' ? v : Array.isArray(v) ? (v[0] as string | undefined) : undefined;
  }

  getMetadata(key: string | symbol): unknown {
    return this._meta.get(key);
  }

  hasMetadata(key: string | symbol): boolean {
    return this._meta.has(key);
  }
}
