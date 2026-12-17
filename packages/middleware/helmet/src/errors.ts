import { describeThrown } from '@nextrush/shared/error';
import { NEXTRUSH_ERROR_BRAND as ERROR_BRAND } from '@nextrush/types';

export class HelmetError extends Error {
  readonly code: string;
  readonly status: number;
  readonly [ERROR_BRAND] = true;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = 'HelmetError';
    this.code = code;
    this.status = status;
  }

  toJSON(): Record<string, unknown> {
    return {
      schema: 'nextrush.error.v1',
      error: this.code,
      code: this.code,
      message: this.message,
      status: this.status,
    };
  }
}

export { describeThrown };
