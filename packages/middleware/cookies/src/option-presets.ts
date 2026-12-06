import type { CookieOptions } from './types.js';

export function secureOptions(options: CookieOptions = {}): CookieOptions {
  return {
    ...options,
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: options.path ?? '/',
  };
}

export function sessionOptions(options: CookieOptions = {}): CookieOptions {
  return {
    ...options,
    httpOnly: true,
    sameSite: 'lax',
    path: options.path ?? '/',
    maxAge: undefined,
    expires: undefined,
  };
}
