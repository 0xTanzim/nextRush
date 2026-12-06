export class StreamAbortedError extends Error {
  override readonly name = 'StreamAbortedError';

  constructor() {
    super('Cannot write to stream: client has disconnected.');
    Object.setPrototypeOf(this, StreamAbortedError.prototype);
  }
}
