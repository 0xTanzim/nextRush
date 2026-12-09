import type { CookieOptions, ParsedCookies } from './types.js';

export interface CookieMiddlewareOptions {
  decode?: (value: string) => string;

  trustProxy?: boolean;

  publicSuffixList?: Iterable<string>;
}

export interface SignedCookieMiddlewareOptions {
  secret: string;

  previousSecrets?: string[];

  trustProxy?: boolean;

  maxAge?: number;
}

export interface CookieContext {
  get(name: string): string | undefined;

  set(name: string, value: string, options?: CookieOptions): void;

  /**
   * Delete a cookie.
   *
   * @param name - Cookie name
   * @param options - Path and domain must match the original cookie
   */
  delete(name: string, options?: Pick<CookieOptions, 'domain' | 'path'>): void;

  /**
   * Get all parsed cookies.
   *
   * @returns Object with all cookie name-value pairs
   */
  all(): ParsedCookies;

  /**
   * Check if a cookie exists.
   *
   * @param name - Cookie name
   * @returns True if cookie exists
   */
  has(name: string): boolean;
}

/**
 * Signed cookie context extension.
 */
export interface SignedCookieContext {
  /**
   * Get a signed cookie value (verified).
   *
   * @param name - Cookie name
   * @returns Cookie value if valid, undefined if invalid/not found
   */
  get(name: string): Promise<string | undefined>;

  /**
   * Set a signed cookie.
   *
   * @param name - Cookie name
   * @param value - Cookie value (will be signed)
   * @param options - Cookie options
   */
  set(name: string, value: string, options?: CookieOptions): Promise<void>;

  /**
   * Delete a signed cookie.
   *
   * @param name - Cookie name
   * @param options - Path and domain must match the original cookie
   */
  delete(name: string, options?: Pick<CookieOptions, 'domain' | 'path'>): void;
}
