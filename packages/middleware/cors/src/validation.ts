import { isOriginSecure, isRegexSafe, isValidOriginFormat, securityWarning } from './security.js';
import type { CorsContext, CorsOptions } from './types.js';

/**
 * Check if the request origin is allowed based on configuration.
 *
 * @param origin - Origin header from request
 * @param allowed - CORS origin configuration
 * @param ctx - Request context
 * @param blockNullOrigin - Whether to block null origins
 * @returns Allowed origin string or false
 *
 * @security This is the core security function. All validation paths must
 * be explicit and defensive. Never trust user input without validation.
 *
 * @example
 * ```typescript
 * // Check if origin is allowed
 * const result = await isOriginAllowed(
 *   'https://example.com',
 *   ['https://example.com', 'https://app.example.com'],
 *   corsContext,
 *   true
 * );
 * // result: 'https://example.com'
 * ```
 */
export function isOriginAllowedSync(
  origin: string,
  allowed: Exclude<CorsOptions['origin'], (...args: never[]) => unknown>,
  blockNullOrigin: boolean,
  allowedSet?: ReadonlySet<string>,
  skipRegexSafetyCheck = false
): string | false {
  if (!isOriginSecure(origin)) {
    securityWarning('Origin failed security checks', { origin });
    return false;
  }

  if (origin === 'null' && blockNullOrigin) {
    return false;
  }

  if (!isValidOriginFormat(origin)) {
    securityWarning('Malformed origin rejected', { origin });
    return false;
  }

  if (allowed === false || allowed === undefined) {
    return false;
  }

  if (allowed === true) {
    securityWarning(
      'Reflecting all origins. Ensure credentials=false or use explicit whitelist.'
    );
    return origin;
  }

  // Wildcard (incompatible with credentials)
  if (allowed === '*') {
    return '*';
  }

  if (typeof allowed === 'string') {
    return allowed === origin ? origin : false;
  }

  if (allowedSet !== undefined) {
    return allowedSet.has(origin) ? origin : false;
  }

  if (Array.isArray(allowed)) {
    return allowed.includes(origin) ? origin : false;
  }

  if (allowed instanceof RegExp) {
    if (!skipRegexSafetyCheck && !isRegexSafe(allowed)) {
      securityWarning('Potentially unsafe regex pattern for origin validation', {
        pattern: allowed.source,
      });
    }
    if (allowed.global || allowed.sticky) {
      allowed.lastIndex = 0;
    }
    return allowed.test(origin) ? origin : false;
  }

  return false;
}

export async function isOriginAllowed(
  origin: string,
  allowed: CorsOptions['origin'],
  ctx: CorsContext,
  blockNullOrigin: boolean
): Promise<string | false> {
  if (typeof allowed !== 'function') {
    return isOriginAllowedSync(origin, allowed, blockNullOrigin);
  }

  if (!isOriginSecure(origin)) {
    securityWarning('Origin failed security checks', { origin });
    return false;
  }

  if (origin === 'null' && blockNullOrigin) {
    return false;
  }

  if (!isValidOriginFormat(origin)) {
    securityWarning('Malformed origin rejected', { origin });
    return false;
  }

  try {
    const result = await allowed(origin, ctx);
    if (typeof result === 'string') {
      if (!isOriginSecure(result)) {
        securityWarning('Dynamic origin validator returned unsafe origin', { result });
        return false;
      }
      if (result !== '*' && !isValidOriginFormat(result)) {
        securityWarning('Dynamic origin validator returned malformed origin', { result });
        return false;
      }
      return result;
    }
    return result ? origin : false;
  } catch (error) {
    securityWarning('Origin validator threw an error', { error, origin });
    return false;
  }
}

export function isOriginInList(origin: string, allowedOrigins: string[]): boolean {
  return allowedOrigins.includes(origin);
}

export function isOriginMatchingPattern(origin: string, pattern: RegExp): boolean {
  if (pattern.global || pattern.sticky) {
    pattern.lastIndex = 0;
  }
  return pattern.test(origin);
}

/**
 * Create a cached origin validator for performance.
 *
 * @param allowedOrigins - Static list of allowed origins
 * @returns Fast lookup function using Set
 *
 * @example
 * ```typescript
 * const isAllowed = createOriginCache(['https://a.com', 'https://b.com']);
 * isAllowed('https://a.com') // true
 * isAllowed('https://c.com') // false
 * ```
 */
export function createOriginCache(allowedOrigins: string[]): (origin: string) => boolean {
  const originSet = new Set(allowedOrigins);
  return (origin: string) => originSet.has(origin);
}
