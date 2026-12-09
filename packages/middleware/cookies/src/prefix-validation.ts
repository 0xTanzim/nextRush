import { HOST_PREFIX, SECURE_PREFIX } from './constants.js';
import type { CookieOptions } from './types.js';
import { SecurityError } from './validation.js';
import type { ValidationResult } from './validation.js';

export function validateSecurePrefix(name: string, options: CookieOptions): ValidationResult {
  const errors: string[] = [];

  if (name.startsWith(SECURE_PREFIX) && options.secure !== true) {
    errors.push(`Cookie with ${SECURE_PREFIX} prefix must have Secure attribute`);
  }

  return { valid: errors.length === 0, errors };
}

export function validateHostPrefix(name: string, options: CookieOptions): ValidationResult {
  const errors: string[] = [];

  if (name.startsWith(HOST_PREFIX)) {
    if (options.secure !== true) {
      errors.push(`Cookie with ${HOST_PREFIX} prefix must have Secure attribute`);
    }
    if (options.domain) {
      errors.push(`Cookie with ${HOST_PREFIX} prefix must not have Domain attribute`);
    }
    if (options.path && options.path !== '/') {
      errors.push(`Cookie with ${HOST_PREFIX} prefix must have Path set to "/"`);
    }
  }

  return { valid: errors.length === 0, errors };
}

export function validatePrefixes(name: string, options: CookieOptions): ValidationResult {
  const secureResult = validateSecurePrefix(name, options);
  const hostResult = validateHostPrefix(name, options);

  return {
    valid: secureResult.valid && hostResult.valid,
    errors: [...secureResult.errors, ...hostResult.errors],
  };
}

export function validateCookiePrefix(name: string, options: CookieOptions): void {
  if (name.startsWith(SECURE_PREFIX) && options.secure !== true) {
    throw new SecurityError(
      `Cookie with ${SECURE_PREFIX} prefix must have Secure attribute`,
      'PREFIX_REQUIRES_SECURE'
    );
  }

  if (name.startsWith(HOST_PREFIX)) {
    if (options.secure !== true) {
      throw new SecurityError(
        `Cookie with ${HOST_PREFIX} prefix must have Secure attribute`,
        'PREFIX_REQUIRES_SECURE'
      );
    }
    if (options.domain) {
      throw new SecurityError(
        `Cookie with ${HOST_PREFIX} prefix must not have Domain attribute`,
        'PREFIX_NO_DOMAIN'
      );
    }
    if (options.path !== '/') {
      throw new SecurityError(
        `Cookie with ${HOST_PREFIX} prefix must have Path set to "/"`,
        'PREFIX_REQUIRES_ROOT_PATH'
      );
    }
  }
}
