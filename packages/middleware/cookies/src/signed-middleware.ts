/**
 * @nextrush/cookies - Signed Cookie Middleware
 *
 * Split out of `middleware.ts` to keep that file under the file-size
 * ceiling. Threads the cookie name through `signCookie`/`unsignCookie` so
 * verification is always context-bound (SEC-07, RFC-031).
 *
 * @packageDocumentation
 */

import type { Context, Middleware } from '@nextrush/types';
import type { SignedCookieContext, SignedCookieMiddlewareOptions } from './middleware-types.js';
import { CapabilityNotInitializedError } from '@nextrush/errors';
import { UNINITIALIZED_COOKIES } from '@nextrush/runtime';
import { createDeleteCookie, serializeCookie } from './serializer.js';
import { resolveSecureOption } from './secure-resolution.js';
import { signCookie, unsignCookieWithRotation, type SigningKeys } from './signing.js';
import type { CookieOptions } from './types.js';

const MAX_PREVIOUS_SECRETS = 10;

class SignedRequestCookieStore implements SignedCookieContext {
  private readonly _ctx: Context;
  private readonly _keys: SigningKeys;
  private readonly _trustProxy: boolean;
  private readonly _maxAge: number | undefined;
  private readonly _acceptLegacy: boolean | undefined;
  private _writes: Map<string, string | null> | undefined = undefined;

  constructor(
    ctx: Context,
    keys: SigningKeys,
    trustProxy: boolean,
    maxAge: number | undefined,
    acceptLegacy: boolean | undefined
  ) {
    this._ctx = ctx;
    this._keys = keys;
    this._trustProxy = trustProxy;
    this._maxAge = maxAge;
    this._acceptLegacy = acceptLegacy;
  }

  async get(name: string): Promise<string | undefined> {
    let value: string | undefined;
    if (this._writes !== undefined && this._writes.has(name)) {
      const override = this._writes.get(name);
      if (override === null) return undefined;
      value = override;
    } else {
      // Reuse ctx.cookies parsed cache instead of re-parsing the Cookie header.
      value = this._ctx.cookies.get(name);
    }
    if (!value) return undefined;

    return unsignCookieWithRotation(name, value, this._keys, {
      maxAge: this._maxAge,
      acceptLegacySignatures: this._acceptLegacy,
    });
  }

  async set(name: string, value: string, cookieOptions: CookieOptions = {}): Promise<void> {
    const signedValue = await signCookie(name, value, this._keys.current, {
      maxAge: this._maxAge,
    });
    const secure = resolveSecureOption(this._ctx, cookieOptions, this._trustProxy);
    const serialized = serializeCookie(name, signedValue, {
      path: '/',
      ...cookieOptions,
      secure,
    });
    this._ctx.set('Set-Cookie', serialized);
    (this._writes ??= new Map()).set(name, signedValue);
  }

  delete(name: string, cookieOptions: Pick<CookieOptions, 'domain' | 'path'> = {}): void {
    const serialized = createDeleteCookie(name, {
      path: '/',
      ...cookieOptions,
    });
    this._ctx.set('Set-Cookie', serialized);
    (this._writes ??= new Map()).set(name, null);
  }
}

export function signedCookies(options: SignedCookieMiddlewareOptions): Middleware {
  const { secret, previousSecrets, trustProxy = false, maxAge, acceptLegacySignatures } = options;

  if (!secret || typeof secret !== 'string') {
    throw new TypeError('signedCookies requires a secret string');
  }
  if (previousSecrets && previousSecrets.length > MAX_PREVIOUS_SECRETS) {
    throw new TypeError(
      `signedCookies accepts at most ${String(MAX_PREVIOUS_SECRETS)} previousSecrets ` +
        `(got ${String(previousSecrets.length)})`
    );
  }

  const keys: SigningKeys = { current: secret, previous: previousSecrets };

  return function signedCookiesMiddleware(ctx: Context, next) {
    if (ctx.cookies === UNINITIALIZED_COOKIES) {
      return Promise.reject(
        new CapabilityNotInitializedError(
          'cookies',
          'signedCookies requires cookies() to be registered first:\n' +
            '  import { cookies, signedCookies } from \'@nextrush/cookies\';\n' +
            '  app.use(cookies());\n' +
            '  app.use(signedCookies({ secret: process.env.COOKIE_SECRET }));'
        )
      );
    }

    const signedContext = new SignedRequestCookieStore(
      ctx,
      keys,
      trustProxy,
      maxAge,
      acceptLegacySignatures
    );

    ctx.cookies.signed = signedContext;
    ctx.state.signedCookies = signedContext;

    return next();
  };
}
