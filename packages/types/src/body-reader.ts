export interface DeferredBodyReader {
  /** Idempotent: caches result, deduplicates in-flight reads, and re-throws cached error on failure. */
  read<T = unknown>(): Promise<T>;
}

export declare const BODY_READER: unique symbol;

export interface BodyReaderCarrier {
  [BODY_READER]?: DeferredBodyReader;
}
