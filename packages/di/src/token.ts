import { DIError } from './errors.js';
import type { Token } from './types.js';

export function createToken<T>(description: string): Token<T> {
  if (typeof description !== 'string' || description.trim().length === 0) {
    throw new DIError(
      'createToken(description) requires a non-empty string description, e.g. createToken<Database>("DATABASE").',
      'DI_INVALID_TOKEN',
    );
  }
  return Symbol(description) as Token<T>;
}

export function isToken(value: unknown): value is Token {
  return typeof value === 'function' || typeof value === 'string' || typeof value === 'symbol';
}
