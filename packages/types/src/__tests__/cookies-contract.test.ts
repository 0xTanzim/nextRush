import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  CookieCapability,
  CookieOptions,
  CookiePriority,
  ParsedCookies,
  SameSiteValue,
  SignedCookieCapability,
} from '../cookies';
import type { Context } from '../context';

describe('Cookie capability contract (type-level)', () => {
  it('CookieCapability and SignedCookieCapability have exact signatures (signed get/set async, delete sync)', () => {
    expectTypeOf<CookieCapability['get']>().toEqualTypeOf<(name: string) => string | undefined>();
    expectTypeOf<CookieCapability['set']>().toEqualTypeOf<
      (name: string, value: string, options?: CookieOptions) => void
    >();
    expectTypeOf<CookieCapability['delete']>().toEqualTypeOf<
      (name: string, options?: Pick<CookieOptions, 'domain' | 'path'>) => void
    >();
    expectTypeOf<CookieCapability['all']>().toEqualTypeOf<() => ParsedCookies>();
    expectTypeOf<CookieCapability['has']>().toEqualTypeOf<(name: string) => boolean>();
    expectTypeOf<CookieCapability['signed']>().toEqualTypeOf<SignedCookieCapability>();
    expectTypeOf<SignedCookieCapability['get']>().toEqualTypeOf<
      (name: string) => Promise<string | undefined>
    >();
    expectTypeOf<SignedCookieCapability['set']>().toEqualTypeOf<
      (name: string, value: string, options?: CookieOptions) => Promise<void>
    >();
    expectTypeOf<SignedCookieCapability['delete']>().toEqualTypeOf<
      (name: string, options?: Pick<CookieOptions, 'domain' | 'path'>) => void
    >();
    expectTypeOf<CookieOptions['httpOnly']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<CookieOptions['maxAge']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<CookieOptions['expires']>().toEqualTypeOf<Date | number | undefined>();
    expectTypeOf<CookieOptions['secure']>().toEqualTypeOf<boolean | 'auto' | undefined>();
    expectTypeOf<CookieOptions['sameSite']>().toEqualTypeOf<SameSiteValue | undefined>();
    expectTypeOf<CookieOptions['priority']>().toEqualTypeOf<CookiePriority | undefined>();
    expectTypeOf<SameSiteValue>().toEqualTypeOf<'strict' | 'lax' | 'none' | boolean>();
    expectTypeOf<CookiePriority>().toEqualTypeOf<'low' | 'medium' | 'high'>();
    const parsed: ParsedCookies = { a: '1' };
    expect(parsed).toEqual({ a: '1' });

    expectTypeOf<Context['cookies']>().toEqualTypeOf<CookieCapability>();
    expectTypeOf<Context['cookies']>().not.toBeNullable();
    expectTypeOf<Context['cookies']>().not.toBeUndefined();
  });
});
