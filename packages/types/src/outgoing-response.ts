// Symbol.for so identity holds across duplicate package instances.
export const OUTGOING_RESPONSE: unique symbol = Symbol.for('nextrush.outgoing.response');

export interface OutgoingResponseHandle {
  readonly status: number;
  readonly committed: boolean;
  readonly body: string | Uint8Array | null;
  getHeader(field: string): string | undefined;
  hasHeader(field: string): boolean;
  getSetCookie(): string[];
  /** Returns `false` if the response was already flushed. */
  setBody(body: string | Uint8Array | null, contentType?: string): boolean;
}
