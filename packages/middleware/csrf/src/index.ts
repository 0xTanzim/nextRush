/**
 * @nextrush/csrf
 *
 * CSRF protection middleware using the Signed Double-Submit Cookie pattern.
 * Implements OWASP recommended approach with HMAC-SHA256 token signing.
 *
 * @packageDocumentation
 */

export { csrf } from './middleware.js';

export type {
  CsrfContext,
  CsrfCookieOptions,
  CsrfMiddleware,
  CsrfOptions,
  SessionBinding,
  SessionIdentifierExtractor,
  TokenExtractor,
} from './types.js';

export { constantTimeEqual, generateToken, validateToken } from './token.js';

export {
  CSRF_FIELD,
  CSRF_HEADER,
  DEFAULT_COOKIE_NAME,
  DEFAULT_IGNORED_METHODS,
  DEFAULT_TOKEN_SIZE,
  ERRORS,
  XSRF_HEADER,
} from './constants.js';
