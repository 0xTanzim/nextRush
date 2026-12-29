import type { CookieOptions } from './types.js';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export class SecurityError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = 'SecurityError';
    this.code = code;
  }
}

export function isSameSiteNone(sameSite: CookieOptions['sameSite']): boolean {
  return sameSite === false || (typeof sameSite === 'string' && sameSite.toLowerCase() === 'none');
}
