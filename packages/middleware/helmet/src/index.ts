/**
 * @nextrush/helmet - Security Headers Middleware
 *
 * Enterprise-grade security headers middleware for NextRush v4.
 * Sets comprehensive HTTP headers following OWASP recommendations.
 *
 * @security Features:
 * - Content Security Policy with nonce support
 * - HSTS with preload validation
 * - Permissions-Policy with type-safe features
 * - Input validation and sanitization
 * - Header injection prevention
 *
 * @packageDocumentation
 */

export { helmet } from './middleware.js';
export default helmet;
import { helmet } from './middleware.js';

export {
  apiHelmet,
  contentSecurityPolicy,
  devHelmet,
  hidePoweredBy,
  hsts,
  logoutHelmet,
  noSniff,
  referrerPolicy,
  staticHelmet,
  strictHelmet,
} from './presets.js';

export {
  analyzeCsp,
  buildCspHeader,
  buildCspWithNonce,
  createCspBuilder,
  CspBuilder,
} from './csp.js';

export {
  buildPermissionsPolicyHeader,
  createPermissionsPolicyBuilder,
  PermissionsPolicyBuilder,
  restrictivePermissionsPolicy,
} from './permissions.js';

export {
  createNoncedScript,
  createNoncedStyle,
  createNonceProvider,
  extractNonce,
  generateCspNonce,
  generateNonce,
  validateNonce,
} from './nonce.js';

export {
  analyzeCspSecurity,
  isBooleanCspDirective,
  isCspValueSafe,
  isUnsafeCspValue,
  isValidCspDirective,
  isValidHash,
  isValidNonce,
  sanitizeCspValue,
  sanitizeHeaderValue,
  securityWarning,
  validateHstsOptions,
} from './validation.js';

export type { HstsValidationResult } from './validation.js';

export {
  BOOLEAN_CSP_DIRECTIVES,
  DEFAULT_CSP_DIRECTIVES,
  DEFAULT_HSTS_MAX_AGE,
  HEADERS,
  MIN_HSTS_PRELOAD_MAX_AGE,
  RECOMMENDED_HSTS_MAX_AGE,
  STRICT_CSP_DIRECTIVES,
  UNSAFE_CSP_VALUES,
  VALID_CSP_DIRECTIVES,
} from './constants.js';

export type {
  ClearSiteDataValue,
  ContentSecurityPolicyDirectives,
  ContentSecurityPolicyOptions,
  CrossOriginEmbedderPolicyValue,
  CrossOriginOpenerPolicyValue,
  CrossOriginResourcePolicyValue,
  CspDirectiveName,
  CspSandboxValue,
  CspSourceValue,
  CspWithNonceOptions,
  HelmetContext,
  HelmetMiddleware,
  HelmetOptions,
  Middleware,
  NonceProvider,
  PermissionsPolicyAllowlist,
  PermissionsPolicyDirectives,
  PermissionsPolicyFeature,
  ReferrerPolicyValue,
  StrictTransportSecurityOptions,
} from './types.js';
