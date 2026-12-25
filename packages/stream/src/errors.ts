import { isNextRushError, NextRushError } from '@nextrush/errors';
import { StructuredError, type StructuredErrorOptions } from '@nextrush/errors/structured';

export class StreamAbortedError extends NextRushError {
  override readonly name = 'StreamAbortedError';

  static override [Symbol.hasInstance](value: unknown): boolean {
    return (
      Function.prototype[Symbol.hasInstance].call(this, value) ||
      (isNextRushError(value) && value.code === 'NR_STREAM_ABORTED')
    );
  }

  constructor() {
    super('Cannot write to stream: client has disconnected.', {
      code: 'NR_STREAM_ABORTED',
      status: 499,
      severity: 'error',
      retryable: false,
      expose: true,
    });
    Object.setPrototypeOf(this, StreamAbortedError.prototype);
  }
}

export class StreamError extends StructuredError {
  constructor(code: string, message: string, options?: StructuredErrorOptions) {
    super(code, message, options);
    this.name = 'StreamError';
  }
}
