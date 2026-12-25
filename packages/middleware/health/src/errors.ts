import { NEXTRUSH_ERROR_BRAND } from '@nextrush/errors/structured';
import type { NextRushDiagnosticError, NextRushErrorEnvelope } from '@nextrush/types';

export class HealthHttpError extends Error implements NextRushDiagnosticError {
  declare readonly [NEXTRUSH_ERROR_BRAND]: true;
  readonly code: string;
  readonly status: number;
  readonly expose = true;
  readonly errorLabel: string;

  constructor(status: number, code: string, errorLabel: string, message: string) {
    super(message);
    this.name = 'HealthHttpError';
    this.status = status;
    this.code = code;
    this.errorLabel = errorLabel;
  }

  toJSON(): NextRushErrorEnvelope {
    return {
      schema: 'nextrush.error.v1',
      error: this.errorLabel,
      code: this.code,
      message: this.message,
      status: this.status,
    };
  }
}

Object.defineProperty(HealthHttpError.prototype, NEXTRUSH_ERROR_BRAND, { value: true });
