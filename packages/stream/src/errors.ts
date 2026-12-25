import { StructuredError, type StructuredErrorOptions } from '@nextrush/errors/structured';

export class StreamAbortedError extends Error {
  override readonly name = 'StreamAbortedError';

  constructor() {
    super('Cannot write to stream: client has disconnected.');
    Object.setPrototypeOf(this, StreamAbortedError.prototype);
  }
}

export class StreamError extends StructuredError {
  constructor(code: string, message: string, options?: StructuredErrorOptions) {
    super(code, message, options);
    this.name = 'StreamError';
  }
}
