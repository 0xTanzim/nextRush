import { NextRushError } from '@nextrush/errors';

export class CorsConfigError extends NextRushError {
  constructor(code: string, message: string, status = 500, fix?: string) {
    super(message, { status, code, expose: true, fix });
    this.name = 'CorsConfigError';
  }
}
