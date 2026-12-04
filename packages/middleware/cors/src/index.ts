/**
 * @nextrush/cors - Enterprise-grade CORS middleware
 *
 * A security-hardened, spec-compliant CORS middleware for NextRush v4.
 * Implements all OWASP recommendations and modern security features.
 *
 * @security
 * - Null origin attack protection
 * - Regex ReDoS mitigation
 * - Credential+wildcard validation
 * - Private Network Access (PNA) support
 * - Origin format validation
 *
 * @packageDocumentation
 */

export { cors, CorsOptionsBuilder, createCorsOptions } from './middleware.js';

export {
  devCors,
  internalCors, simpleCors, staticAssetsCors, strictCors
} from './presets.js';

export type {
  CorsContext,
  CorsOptions,
  OriginOption,
  OriginValidator
} from './types.js';

export {
  createOriginCache, isOriginAllowed,
  isOriginInList,
  isOriginMatchingPattern
} from './validation.js';

export {
  appendVary, buildMethodList, headerContains, normalizeHeaders, parseHeaderList, setVaryHeaders
} from './headers.js';

export {
  isOriginSecure, isRegexSafe, isValidOriginFormat, securityWarning
} from './security.js';

export type { SecuritySeverity } from './security.js';

export {
  CORS_HEADERS, DEFAULT_MAX_AGE, DEFAULT_METHODS,
  DEFAULT_OPTIONS_SUCCESS_STATUS, ORIGIN_HEADER, PREFLIGHT_INDICATORS, VARY_HEADER
} from './constants.js';

export type { Context, Middleware, Next } from '@nextrush/types';

import { cors } from './middleware.js';
export default cors;
