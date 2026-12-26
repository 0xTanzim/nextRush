import type { CookieCapability, SignedCookieCapability } from '@nextrush/types';
import { CapabilityNotInitializedError } from './capability';

const COOKIE_INSTALL_INSTRUCTIONS =
  'Install @nextrush/cookies and register: app.use(cookies());';
const SIGNED_COOKIE_INSTALL_INSTRUCTIONS =
  'Install @nextrush/cookies and register: app.use(signedCookies({ secret: process.env.COOKIE_SECRET }));';

function stubMethods(cap: string, msg: string, keys: readonly string[], extra?: object): unknown {
  const obj: Record<string, unknown> = { ...extra };
  const fail = (): never => {
    throw new CapabilityNotInitializedError(cap, msg);
  };
  for (const k of keys) obj[k] = fail;
  return Object.freeze(obj);
}

export const UNINITIALIZED_SIGNED_COOKIES: SignedCookieCapability = /* @__PURE__ */ stubMethods(
  'signedCookies',
  SIGNED_COOKIE_INSTALL_INSTRUCTIONS,
  ['get', 'set', 'delete']
) as SignedCookieCapability;

export const UNINITIALIZED_COOKIES: CookieCapability = /* @__PURE__ */ stubMethods(
  'cookies',
  COOKIE_INSTALL_INSTRUCTIONS,
  ['get', 'set', 'delete', 'all', 'has'],
  { signed: UNINITIALIZED_SIGNED_COOKIES }
) as CookieCapability;
