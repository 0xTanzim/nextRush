export type SameSiteValue = 'strict' | 'lax' | 'none' | boolean;

export type CookiePriority = 'low' | 'medium' | 'high';

export interface CookieOptions {
  domain?: string;
  expires?: Date | number;
  /** @default true */
  httpOnly?: boolean;
  /** Precedes `expires` if both are set; 0 expires immediately. */
  maxAge?: number;
  /** @default '/' */
  path?: string;
  /** @default 'lax' */
  sameSite?: SameSiteValue;
  /**
   * `'auto'` (default) emits `Secure` unless the request is plaintext loopback;
   * untrusted `X-Forwarded-Proto: https` never suppresses `Secure`.
   * Required for `SameSite=None` and `__Secure-` / `__Host-` prefixes.
   * @default 'auto'
   */
  secure?: boolean | 'auto';
  priority?: CookiePriority;
  partitioned?: boolean;
}

export type ParsedCookies = Record<string, string>;

export interface CookieCapability {
  get(name: string): string | undefined;
  set(name: string, value: string, options?: CookieOptions): void;
  delete(name: string, options?: Pick<CookieOptions, 'domain' | 'path'>): void;
  all(): ParsedCookies;
  has(name: string): boolean;
  signed: SignedCookieCapability;
}

export interface SignedCookieCapability {
  /** Returns `undefined` indistinguishably for missing, malformed, tampered, mismatched, or expired cookies. */
  get(name: string): Promise<string | undefined>;
  set(name: string, value: string, options?: CookieOptions): Promise<void>;
  delete(name: string, options?: Pick<CookieOptions, 'domain' | 'path'>): void;
}
