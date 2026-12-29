import { COMMON_PUBLIC_SUFFIXES, CRLF_CHARS } from './constants.js';
import type { ValidationResult } from './validation-shared.js';

export interface PublicSuffixOptions {
  publicSuffixList?: Iterable<string>;
}

let unrecognizedSuffixWarned = false;

function warnUnrecognizedSuffixOnce(domain: string): void {
  if (unrecognizedSuffixWarned) return;
  unrecognizedSuffixWarned = true;
  console.warn(
    `[@nextrush/cookies] Domain "${domain}" has an unrecognized public suffix. ` +
      'Supply a publicSuffixList entry if this is a shared-hosting domain, or ' +
      'ignore if this is expected. See the README for the publicSuffixList option.'
  );
}

export function resetUnrecognizedSuffixWarning(): void {
  unrecognizedSuffixWarned = false;
}

export function isPublicSuffix(domain: string, options: PublicSuffixOptions = {}): boolean {
  if (!domain || typeof domain !== 'string') return false;

  const normalized = domain.startsWith('.') ? domain.slice(1) : domain;
  const lower = normalized.toLowerCase();
  const injected = new Set(options.publicSuffixList ?? []);

  if (COMMON_PUBLIC_SUFFIXES.has(lower) || injected.has(lower)) {
    return true;
  }

  const parts = lower.split('.');
  if (parts.length === 1) {
    return COMMON_PUBLIC_SUFFIXES.has(parts[0] ?? '') || injected.has(parts[0] ?? '');
  }

  if (parts.length === 2) {
    const suffix = parts.join('.');
    if (COMMON_PUBLIC_SUFFIXES.has(suffix) || injected.has(suffix)) {
      return true;
    }
  }

  return false;
}

export function validateDomain(
  domain: string,
  options: PublicSuffixOptions = {}
): ValidationResult {
  const errors: string[] = [];

  if (!domain) {
    return { valid: true, errors: [] };
  }

  if (typeof domain !== 'string') {
    errors.push('Domain must be a string');
    return { valid: false, errors };
  }

  if (CRLF_CHARS.test(domain)) {
    errors.push('Domain contains CRLF characters (potential header injection)');
    return { valid: false, errors };
  }

  // Remove leading dot if present (RFC 6265)
  const normalizedDomain = domain.startsWith('.') ? domain.slice(1) : domain;

  if (isPublicSuffix(normalizedDomain, options)) {
    errors.push(`Domain "${domain}" appears to be a public suffix`);
  } else {
    const parts = normalizedDomain.toLowerCase().split('.');
    if (parts.length > 1) {
      warnUnrecognizedSuffixOnce(domain);
    }
  }

  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9.-]*[a-zA-Z0-9]$/.test(normalizedDomain) &&
    normalizedDomain.length > 1
  ) {
    errors.push('Domain has invalid format');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Check if a domain is valid.
 *
 * @param domain - Domain to validate
 * @returns True if domain format is valid
 */
export function isValidDomain(domain: string): boolean {
  if (!domain || typeof domain !== 'string') {
    return false;
  }

  if (CRLF_CHARS.test(domain)) {
    return false;
  }

  if (/[;\s,<>]/.test(domain)) {
    return false;
  }

  const normalized = domain.startsWith('.') ? domain.slice(1) : domain;

  if (!normalized || normalized === '.') {
    return false;
  }

  if (normalized.length === 1) {
    return /^[a-zA-Z0-9]$/.test(normalized);
  }

  return (
    /^[a-zA-Z0-9][a-zA-Z0-9.-]*[a-zA-Z0-9]$/.test(normalized) &&
    !normalized.includes('..') &&
    !/-\.|\.-/.test(normalized)
  );
}
