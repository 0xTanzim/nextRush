/**
 * @nextrush/runtime - Uninitialized Cookie Capability Stubs (RFC-034)
 *
 * `Context.cookies` always exists; before the `cookies()` middleware runs it
 * references these frozen, process-shared stubs. Reading or inspecting the
 * property is safe — invoking any operation throws
 * `CapabilityNotInitializedError` with a WHAT / WHY / HOW / WHERE diagnostic.
 *
 * The stubs live here, not in `@nextrush/cookies`, so no package in the
 * core/runtime/adapter layers ever imports middleware code. Activation is a
 * plain reference swap performed by the middleware: `ctx.cookies = store`.
 *
 * @packageDocumentation
 */

import { CapabilityNotInitializedError } from '@nextrush/errors';
import type { CookieCapability, SignedCookieCapability } from '@nextrush/types';

const installMsg = (fn: string, arg = ''): string =>
  `Install @nextrush/cookies and register: app.use(${fn}(${arg}));`;

const COOKIE_INSTALL_INSTRUCTIONS = installMsg('cookies');
const SIGNED_COOKIE_INSTALL_INSTRUCTIONS = installMsg(
  'signedCookies',
  '{ secret: process.env.COOKIE_SECRET }'
);

function stubMethods(cap: string, msg: string, keys: readonly string[], extra?: object): unknown {
  const obj: Record<string, unknown> = { ...extra };
  const fail = (): never => {
    throw new CapabilityNotInitializedError(cap, msg);
  };
  for (const k of keys) obj[k] = fail;
  return Object.freeze(obj);
}

export const UNINITIALIZED_SIGNED_COOKIES: SignedCookieCapability = stubMethods(
  'signedCookies',
  SIGNED_COOKIE_INSTALL_INSTRUCTIONS,
  ['get', 'set', 'delete']
) as SignedCookieCapability;

export const UNINITIALIZED_COOKIES: CookieCapability = stubMethods(
  'cookies',
  COOKIE_INSTALL_INSTRUCTIONS,
  ['get', 'set', 'delete', 'all', 'has'],
  { signed: UNINITIALIZED_SIGNED_COOKIES }
) as CookieCapability;
