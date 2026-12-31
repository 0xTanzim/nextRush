import { DI_TOKEN } from '@nextrush/stage-meta';
import { DIError } from './errors.js';
import type { Token, TokenInput } from './types.js';

export function createToken<T>(description: string): Token<T> {
  if (typeof description !== 'string' || description.trim().length === 0) {
    throw new DIError(
      'createToken(description) requires a non-empty string description, e.g. createToken<Database>("DATABASE").',
      'DI_INVALID_TOKEN',
    );
  }
  return Symbol(description);
}

export function isToken(value: unknown): value is Token {
  return typeof value === 'function' || typeof value === 'string' || typeof value === 'symbol';
}

export function unwrapToken<T = unknown>(value: TokenInput<T>): Token<T> {
  const raw: unknown = value;
  if (typeof raw === 'object' && raw !== null && DI_TOKEN in raw) {
    const inner: unknown = (raw as Record<symbol, unknown>)[DI_TOKEN];
    if (isToken(inner)) return inner as Token<T>;
    throw new DIError(
      'Invalid [DI_TOKEN] carrier: expected a symbol, string, or constructor token.',
      'DI_INVALID_TOKEN',
    );
  }
  return value as Token<T>;
}
