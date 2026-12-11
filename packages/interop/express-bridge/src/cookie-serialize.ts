import { NextRushError } from '@nextrush/errors';
import { UnsupportedExpressApiError } from './errors';

export interface ExpressCookieOptions {
  domain?: string;
  path?: string;
  expires?: Date;
  maxAge?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'strict' | 'lax' | 'none' | boolean;
  priority?: string;
  partitioned?: boolean;
  signed?: boolean;
  encode?: (value: string) => string;
}

const COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function assertSafeCookieAttr(label: string, value: string): void {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x3b) {
      throw new NextRushError(
        `Invalid cookie ${label}: must not contain control characters or semicolons`,
        {
          status: 400,
          code: 'EXPRESS_INVALID_COOKIE',
          fix: `Sanitize cookie ${label} to remove semicolons and ASCII control characters before calling res.cookie().`,
        },
      );
    }
  }
}

export function serializeCookie(
  name: string,
  value: string,
  options: ExpressCookieOptions = {}
): string {
  if (options.signed === true) {
    throw new UnsupportedExpressApiError('res.cookie({ signed: true })');
  }

  if (!COOKIE_NAME_RE.test(name)) {
    throw new NextRushError(`Invalid cookie name: "${name}"`, {
      status: 400,
      code: 'EXPRESS_INVALID_COOKIE',
      fix: 'Use an RFC 6265 token cookie name containing only ASCII token characters.',
    });
  }

  const encode = options.encode ?? encodeURIComponent;
  const encodedValue = encode(value);
  assertSafeCookieAttr('value', encodedValue);
  let out = `${name}=${encodedValue}`;

  if (options.maxAge !== undefined) {
    const maxAge = options.maxAge - 0;
    if (!Number.isNaN(maxAge)) {
      out += `; Max-Age=${Math.floor(maxAge / 1000).toString()}`;
    }
  }

  if (options.domain !== undefined) {
    assertSafeCookieAttr('domain', options.domain);
    out += `; Domain=${options.domain}`;
  }

  const path = options.path ?? '/';
  assertSafeCookieAttr('path', path);
  out += `; Path=${path}`;

  if (options.expires !== undefined) {
    out += `; Expires=${options.expires.toUTCString()}`;
  }

  if (options.httpOnly === true) {
    out += '; HttpOnly';
  }

  if (options.secure === true) {
    out += '; Secure';
  }

  if (options.partitioned === true) {
    out += '; Partitioned';
  }

  if (options.priority !== undefined) {
    assertSafeCookieAttr('priority', options.priority);
    out += `; Priority=${options.priority}`;
  }

  if (options.sameSite !== undefined) {
    const sameSite = options.sameSite === true ? 'Strict' : options.sameSite === false ? 'None' : options.sameSite;
    assertSafeCookieAttr('sameSite', sameSite);
    out += `; SameSite=${sameSite}`;
  }

  return out;
}
