import { StructuredError, type StructuredErrorOptions } from '@nextrush/errors/structured';

export class OtelError extends StructuredError {
  constructor(code: string, message: string, options?: StructuredErrorOptions) {
    super(code, message, options);
    this.name = 'OtelError';
  }
}
