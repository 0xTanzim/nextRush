/**
 * @nextrush/cookies - Cookie Middleware
 *
 * Middleware for parsing and setting cookies in NextRush applications.
 * Includes security hardening: CRLF prevention, prefix validation, domain
 * validation, and `secure: 'auto'` transport resolution (SEC-08). Signed
 * cookies live in `signed-middleware.ts`; option presets in
 * `option-presets.ts`.
 *
 * @packageDocumentation
 */

import type { Context, Middleware } from '@nextrush/types';
import type { CookieCapability, CookieOptions, ParsedCookies, SignedCookieCapability } from '@nextrush/types';
import { UNINITIALIZED_SIGNED_COOKIES } from '@nextrush/runtime';
import type { CookieContext, CookieMiddlewareOptions } from './middleware-types.js';
import { parseCookies } from './parser.js';
import { createDeleteCookie, serializeCookie } from './serializer.js';
import { resolveSecureOption } from './secure-resolution.js';
import { sanitizeCookieValue } from './validation.js';
import { warnCookieDecodeFailedOnce, warnStateCookiesDeprecatedOnce } from './deprecation.js';

export { secureOptions, sessionOptions } from './option-presets.js';
export { signedCookies } from './signed-middleware.js';

class RequestCookieStore implements CookieCapability, CookieContext {
  private readonly _ctx: Context;
  private readonly _trustProxy: boolean;
  private readonly _decode: ((value: string) => string) | undefined;
  private _parsed: ParsedCookies | undefined = undefined;
  private _pendingWrites: Map<string, string | null> | undefined = undefined;
  private _autoSecure: boolean | undefined = undefined;
  signed: SignedCookieCapability = UNINITIALIZED_SIGNED_COOKIES;

  constructor(
    ctx: Context,
    trustProxy: boolean,
    decode: ((value: string) => string) | undefined
  ) {
    this._ctx = ctx;
    this._trustProxy = trustProxy;
    this._decode = decode;
  }

  private _ensureParsed(): ParsedCookies {
    let parsed = this._parsed;
    if (parsed !== undefined) return parsed;

    // Parse lazily on first read so routes that never access cookies pay 0 parse cost.
    const rawCookie = this._ctx.get('cookie') ?? this._ctx.headers.cookie;
    const cookieHeader = Array.isArray(rawCookie) ? rawCookie.join('; ') : rawCookie;
    parsed = parseCookies(cookieHeader, {
      decode: this._decode === undefined,
    });

    if (this._decode !== undefined) {
      for (const name of Object.keys(parsed)) {
        const value = parsed[name]!;
        try {
          parsed[name] = sanitizeCookieValue(this._decode(value));
        } catch {
          warnCookieDecodeFailedOnce(name);
        }
      }
    }

    if (this._pendingWrites !== undefined) {
      for (const [k, v] of this._pendingWrites) {
        if (v === null) {
          // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
          delete parsed[k];
        } else {
          parsed[k] = v;
        }
      }
      this._pendingWrites = undefined;
    }

    this._parsed = parsed;
    return parsed;
  }

  get(name: string): string | undefined {
    return this._ensureParsed()[name];
  }

  /** @internal */
  _warmCustomDecode(): void {
    this._ensureParsed();
  }

  set(name: string, value: string, cookieOptions: CookieOptions = {}): void {
    const requested = cookieOptions.secure ?? 'auto';
    const secure =
      requested === 'auto'
        ? (this._autoSecure ??= resolveSecureOption(this._ctx, cookieOptions, this._trustProxy))
        : requested;
    const serialized = serializeCookie(name, value, {
      path: '/',
      ...cookieOptions,
      secure,
    });
    // Write eagerly (CK-1): the Node adapter commits the response the moment
    // the handler calls ctx.json()/send(), so Set-Cookie must be emitted at
    // set() time (before the commit).
    this._ctx.set('Set-Cookie', serialized);
    if (this._parsed !== undefined) {
      this._parsed[name] = value;
    } else {
      (this._pendingWrites ??= new Map()).set(name, value);
    }
  }

  delete(name: string, cookieOptions: Pick<CookieOptions, 'domain' | 'path'> = {}): void {
    const serialized = createDeleteCookie(name, {
      path: '/',
      ...cookieOptions,
    });
    this._ctx.set('Set-Cookie', serialized);
    if (this._parsed !== undefined) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete this._parsed[name];
    } else {
      (this._pendingWrites ??= new Map()).set(name, null);
    }
  }

  all(): ParsedCookies {
    return { ...this._ensureParsed() };
  }

  has(name: string): boolean {
    return Object.hasOwn(this._ensureParsed(), name);
  }
}

export function cookies(options: CookieMiddlewareOptions = {}): Middleware {
  const { decode, trustProxy = false } = options;

  return function cookiesMiddleware(ctx: Context, next) {
    const cookieContext = new RequestCookieStore(ctx, trustProxy, decode);
    if (decode !== undefined) {
      cookieContext._warmCustomDecode();
    }

    // Activate the first-class capability (RFC-034) synchronously without async wrapper overhead.
    ctx.cookies = cookieContext;
    ctx.state.cookies = cookieContext;
    warnStateCookiesDeprecatedOnce();

    return next();
  };
}
