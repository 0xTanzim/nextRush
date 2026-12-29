import { CRLF_CHARS } from './constants.js';
import type { ValidationResult } from './validation-shared.js';

function hasUnsafeEncodedByte(path: string): boolean {
  return /%(?:0[0-9a-f]|1[0-9a-f]|7f|3b|5c)/i.test(path);
}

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

  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    if ((c >= 0x01 && c <= 0x1f && c !== 0x0a && c !== 0x0d) || c === 0x7f) {
      errors.push('Path contains control characters (potential header injection)');
      break;
    }
  }

  if (/[;\\"]|\.\./.test(path)) {
    errors.push('Path contains forbidden characters or dot segments');
  }

  if (hasUnsafeEncodedByte(path)) {
    errors.push('Path contains percent-encoded control characters or semicolons');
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

  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) {
      return false;
    }
  }

  if (path.includes('..') || /%2e%2e|%2e\.|\.%2e/i.test(path)) {
    return false;
  }

  if (/[;\s<>\\"]/.test(path)) {
    return false;
  }

  if (hasUnsafeEncodedByte(path)) {
    return false;
  }

  if (/%5c/i.test(path)) {
    return false;
  }

  return true;
}
