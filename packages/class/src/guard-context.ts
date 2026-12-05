import type { GuardContext, RouteContext } from './types.js';

/**
 * Zero-copy, lazy read-only GuardContext view over `RouteContext` (RFC-051).
 *
 * Uses a single monomorphic internal slot (`_ctx`) for fast inline-cached
 * property access in V8 and JSC (avoiding private-field lookup overhead) while
 * keeping `headers`, `query`, and `body` strictly lazy and omitting all
 * response-mutating methods.
 */
export class LazyGuardContext implements GuardContext {
  private readonly _ctx: RouteContext;

  constructor(ctx: RouteContext) {
    this._ctx = ctx;
  }

  get method(): string {
    return this._ctx.method;
  }

  get path(): string {
    return this._ctx.path;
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

  get(name: string): string | undefined {
    const ctx = this._ctx;
    if (typeof ctx.get === 'function') {
      return ctx.get(name);
    }
    const v = ctx.headers[name.toLowerCase()];
    return typeof v === 'string' ? v : Array.isArray(v) ? (v[0] as string | undefined) : undefined;
  }
}
