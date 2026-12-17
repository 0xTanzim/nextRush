import {
  BOOLEAN_CSP_DIRECTIVES,
  CSP_FORBIDDEN_CHARS,
  HASH_PATTERN,
  MIN_HSTS_PRELOAD_MAX_AGE,
  NONCE_PATTERN,
  UNSAFE_CSP_VALUES,
  VALID_CSP_DIRECTIVES,
} from './constants.js';
import { HelmetError } from './errors.js';
import type { CspDirectiveName, StrictTransportSecurityOptions } from './types.js';

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function sanitizeHeaderValue(value: string): string {
  if (hasControlChars(value)) {
    throw new HelmetError(
      'HELMET_INVALID_HEADER_VALUE',
      `[@nextrush/helmet] Security Error: Header value contains control characters. ` +
        `This could allow HTTP response splitting attacks.`
    );
  }

  return value.trim();
}

export function isCspValueSafe(value: string): boolean {
  return !CSP_FORBIDDEN_CHARS.test(value);
}

export function sanitizeCspValue(value: string): string {
  const trimmed = value.trim();

  if (!isCspValueSafe(trimmed)) {
    throw new HelmetError(
      'HELMET_INVALID_CSP_VALUE',
      `[@nextrush/helmet] Security Error: CSP value "${trimmed}" contains ` +
        `forbidden characters (semicolons or newlines).`
    );
  }

  return trimmed;
}

export function isValidCspDirective(directive: string): directive is CspDirectiveName {
  return VALID_CSP_DIRECTIVES.includes(directive as CspDirectiveName);
}

export function isBooleanCspDirective(directive: string): boolean {
  return (BOOLEAN_CSP_DIRECTIVES as readonly string[]).includes(directive);
}

export function isUnsafeCspValue(value: string): boolean {
  return UNSAFE_CSP_VALUES.includes(value as (typeof UNSAFE_CSP_VALUES)[number]);
}

export function isValidNonce(nonce: string): boolean {
  if (nonce.length < 16) {
    return false;
  }
  return NONCE_PATTERN.test(nonce);
}

export function isValidHash(hash: string): boolean {
  return HASH_PATTERN.test(hash);
}

export interface HstsValidationResult {
  valid: boolean;
  warnings: string[];
  errors: string[];
}

export function validateHstsOptions(options: StrictTransportSecurityOptions): HstsValidationResult {
  const result: HstsValidationResult = {
    valid: true,
    warnings: [],
    errors: [],
  };

  const { maxAge = 0, includeSubDomains, preload } = options;

  if (!Number.isFinite(maxAge) || maxAge < 0) {
    result.valid = false;
    result.errors.push('max-age must be a finite non-negative number');
  }

  if (maxAge > 0 && maxAge < 86400) {
    result.warnings.push(
      'HSTS max-age is less than 1 day. Consider using at least 180 days (15552000 seconds).'
    );
  }

  if (preload) {
    if (maxAge < MIN_HSTS_PRELOAD_MAX_AGE) {
      result.warnings.push(
        `HSTS preload requires max-age of at least ${String(MIN_HSTS_PRELOAD_MAX_AGE)} seconds (1 year). ` +
          `Current: ${String(maxAge)} seconds.`
      );
    }

    if (!includeSubDomains) {
      result.warnings.push('HSTS preload requires includeSubDomains to be enabled.');
    }
  }

  return result;
}

export function securityWarning(message: string, details?: Record<string, unknown>): void {
  const proc = typeof process !== 'undefined' ? process : undefined;
  if (proc?.env.NODE_ENV !== 'production') {
    const fullMessage = `[@nextrush/helmet] SECURITY WARNING: ${message}`;
    if (details) {
      console.warn(fullMessage, details);
    } else {
      console.warn(fullMessage);
    }
  }
}

/**
 * Analyze CSP directives for potential security issues.
 *
 * @param directives - CSP directives to analyze
 * @returns Array of warning messages
 */
export function analyzeCspSecurity(directives: Record<string, unknown>): string[] {
  const warnings: string[] = [];

  for (const [directive, value] of Object.entries(directives)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && isUnsafeCspValue(item)) {
          warnings.push(
            `CSP directive '${directive}' contains potentially unsafe value '${item}'.`
          );
        }
      }

      if (directive.endsWith('-src') && value.includes('*')) {
        warnings.push(`CSP directive '${directive}' uses wildcard '*' which allows any source.`);
      }
    }
  }

  if (!('default-src' in directives)) {
    warnings.push("CSP is missing 'default-src' directive.");
  }

  if (!('object-src' in directives)) {
    warnings.push(
      "CSP is missing 'object-src' directive. Consider adding \"'none'\" to block plugins."
    );
  }

  if (!('base-uri' in directives)) {
    warnings.push("CSP is missing 'base-uri' directive. Consider adding \"'self'\" or \"'none'\".");
  }

  return warnings;
}
