/**
 * @nextrush/runtime - per-call response arguments (RFC-048)
 *
 * One resolver for the second argument `ctx.json()`, `ctx.html()` and `ctx.send()`
 * accept: a numeric status or a `ResponseOptions` object. Both adapter families
 * (the Web builder contexts and the Node context) call it, so the precedence and
 * rejection rules are identical by construction.
 *
 * @packageDocumentation
 */

import type { ResponseHeaders, ResponseOptions } from '@nextrush/types';
import { isHeaderField } from './outgoing-headers';

/** Lowest status every shipped adapter can answer. */
const MIN_STATUS = 200;
/** Highest status every shipped adapter can answer (platform `Response` limit). */
const MAX_STATUS = 599;

/** The minimal write surface needed to apply supplied headers to a response. */
export interface HeaderWriter {
  set(field: string, value: string | number | string[]): void;
}

/** The resolved status and headers for one response call. */
export interface ResolvedResponseArgs {
  readonly status: number;
  readonly headers: ResponseHeaders | undefined;
}

/**
 * Reject a status the adapters cannot answer identically.
 *
 * @remarks
 * 200-599 is the intersection of the Web `Response` range and what Node's
 * `writeHead` accepts; the adapters disagree outside it. The carried
 * `ctx.status` assignment path is deliberately not validated — that is existing
 * behavior and out of this contract's scope.
 *
 * @param status - The explicit status supplied by the caller.
 * @param helper - The response helper name, used in the error message.
 * @throws RangeError when the value is not an integer in 200-599.
 */
export function assertResponseStatus(status: number, helper: string): void {
  if (
    typeof status !== 'number' ||
    !Number.isInteger(status) ||
    status < MIN_STATUS ||
    status > MAX_STATUS
  ) {
    throw new RangeError(`ctx.${helper}() invalid status ${String(status)} (200-599)`);
  }
}

export function applyResponseHeaders(
  target: HeaderWriter,
  headers: ResponseHeaders | undefined
): void {
  if (headers === undefined) return;

  const fields = Object.keys(headers);
  for (const field of fields) {
    if (isHeaderField(field, 'content-length', 0x63)) {
      throw new TypeError(`Cannot set ${field}: Content-Length is derived by framework`);
    }
  }
  for (const field of fields) {
    const value = headers[field];
    if (value !== undefined) target.set(field, value);
  }
}

export function resolveResponseArgs(
  arg: number | ResponseOptions | undefined,
  fallback: number,
  helper: 'json' | 'send' | 'html'
): ResolvedResponseArgs {
  const value: unknown = arg;
  if (value === undefined) return { status: fallback, headers: undefined };

  let status: number | undefined;
  let headers: ResponseHeaders | undefined;
  if (typeof value === 'number') {
    status = value;
  } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const options = value as ResponseOptions;
    status = options.status;
    headers = options.headers;
  } else {
    throw new TypeError(`ctx.${helper}() expected status or options object`);
  }
  if (status === undefined) return { status: fallback, headers };
  assertResponseStatus(status, helper);
  return { status, headers };
}
