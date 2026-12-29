import type { PublicSuffixOptions } from './domain-validation.js';
import { isPublicSuffix, isValidDomain } from './domain-validation.js';
import { isValidPath } from './path-validation.js';
import type { CookieOptions } from './types.js';
import { isSameSiteNone, SecurityError } from './validation-shared.js';

export function validateCookieOptions(
  options: CookieOptions,
  suffixOptions: PublicSuffixOptions = {}
): void {
  if (options.domain) {
    if (isPublicSuffix(options.domain, suffixOptions)) {
      throw new SecurityError(
        `Domain "${options.domain}" is a public suffix`,
        'PUBLIC_SUFFIX_DOMAIN'
      );
    }
    if (!isValidDomain(options.domain)) {
      throw new SecurityError(`Invalid domain format: "${options.domain}"`, 'INVALID_DOMAIN');
    }
  }

  if (options.path && !isValidPath(options.path)) {
    throw new SecurityError(`Invalid path: "${options.path}"`, 'INVALID_PATH');
  }

  if (isSameSiteNone(options.sameSite) && options.secure !== true) {
    throw new SecurityError(
      'SameSite=None requires the Secure attribute',
      'SAMESITE_NONE_REQUIRES_SECURE'
    );
  }
}
