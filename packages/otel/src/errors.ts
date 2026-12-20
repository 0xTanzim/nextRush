import { StructuredError, type StructuredErrorOptions } from '@nextrush/shared/error';

export class OtelError extends StructuredError {
  constructor(code: string, message: string, options?: StructuredErrorOptions) {
    super(code, message, options);
    this.name = 'OtelError';
  }
}
