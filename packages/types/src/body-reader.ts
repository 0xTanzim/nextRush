export interface DeferredBodyReader {
  /** Idempotent: caches result, deduplicates in-flight reads, and re-throws cached error on failure. */
  read<T = unknown>(): Promise<T>;
}

// Symbol.for so duplicated module graphs (source vs build) resolve the same key.
export const BODY_READER: unique symbol = Symbol.for('@nextrush/body-reader');

export interface BodyReaderCarrier {
  [BODY_READER]?: DeferredBodyReader;
}
