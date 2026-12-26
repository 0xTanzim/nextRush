import { NextRushError } from '@nextrush/errors';

export class RateLimitConfigError extends NextRushError {
  constructor(code: string, message: string, status = 500) {
    super(message, { status, code, expose: true });
    this.name = 'RateLimitConfigError';
  }
}
