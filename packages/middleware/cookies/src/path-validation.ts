import { CRLF_CHARS } from './constants.js';
import type { ValidationResult } from './validation.js';

export function validatePath(path: string): ValidationResult {
  const errors: string[] = [];

  if (!path) {
    return { valid: true, errors: [] };
  }

  if (CRLF_CHARS.test(path)) {
    errors.push('Path contains CRLF characters (potential header injection)');
  }

  if (!path.startsWith('/')) {
    errors.push('Path must start with "/"');
  }

  if (path.includes('\0')) {
    errors.push('Path contains null byte');
  }

  return { valid: errors.length === 0, errors };
}

export function isValidPath(path: string): boolean {
  if (!path || typeof path !== 'string') {
    return false;
  }

  if (!path.startsWith('/')) {
    return false;
  }

  if (CRLF_CHARS.test(path)) {
    return false;
  }

  if (path.includes('..') || /%2e%2e|%2e\.|\.%2e/i.test(path)) {
    return false;
  }

  if (/[;\s<>]/.test(path)) {
    return false;
  }

  if (/%5c/i.test(path)) {
    return false;
  }

  return true;
}
