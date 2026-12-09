import { NextRushError } from './base';

export class HeaderValidationError extends NextRushError {
  constructor(message: string) {
    super(message, { status: 500, code: 'HEADER_VALIDATION_ERROR', expose: false });
  }
}
