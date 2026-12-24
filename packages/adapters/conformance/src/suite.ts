export type { ConformanceSuiteOptions } from './scenarios/shared';
export { defineRequestConformance } from './scenarios/request';
export { defineResponseConformance } from './scenarios/response';
export { defineRuntimeConformance } from './scenarios/streaming';
export { defineCookieConformance } from './scenarios/security';
export { defineObservabilityConformance } from './scenarios/telemetry';

import type { ConformanceDriver } from './drivers/types';
import type { ConformanceSuiteOptions } from './scenarios/shared';
import { defineRequestConformance } from './scenarios/request';
import { defineResponseConformance } from './scenarios/response';
import { defineRuntimeConformance } from './scenarios/streaming';
import { defineCookieConformance } from './scenarios/security';
import { defineObservabilityConformance } from './scenarios/telemetry';
import { computeConformanceManifestHash } from './scenario';

export const EXPECTED_CONFORMANCE_SCENARIO_IDS = [
  '#1 request line: method upper-cased; path split from query',
  '#2 query parsing: repeats become arrays; proto-pollution keys rejected',
  '#2 query parsing: malformed percent sequences survive verbatim; bare keys and + follow the shared rules',
  '#2 query parsing: encoded denial keys are rejected after decoding, exactly like literal ones',
  '#2 query parsing: the shared length and parameter bounds answer empty/capped, never partial',
  '#3 route params: default empty; writable and readable across middleware',
  '#3 route params: a case-insensitive match binds the case the client sent',
  '#3 route params: a wildcard keeps its case and its inner slashes',
  '#3 route params: a mounted router binds the case the client sent through the mount prefix',
  '#3 route params: percent-encoded values decode in the handler; + stays literal in a path segment',
  '#4 request headers: ctx.get() is case-insensitive',
  '#4 request headers: duplicate fields read back as one comma-joined value via ctx.get()',
  '#11 body reading: text and json read identically',
  '#11 body reading: over-limit body → 413 (BodyTooLarge)',
  '#11 body reading: a body exactly at the default limit is accepted',
  '#11 body reading: re-read after stream() → 400 (BodyConsumed)',
  '#16 state bag: mutable and shared across middleware',
  '#17 middleware order: onion (before down, after up)',
  '#18 extension lifecycle: setup() runs before the handler',
  '#20 (F-02) streaming: ctx.stream() delivers written chunks concatenated, in order',
  '#20 (F-02) SSE: ctx.sse() delivers well-formed text/event-stream events',
  '#28 request line: a dot-segment target is rejected where the platform preserves it',
  '#50 HTTP QUERY (RFC 10008): static and parametric routes with JSON body and query params',
  '#51 HTTP QUERY (RFC 10008): empty body QUERY succeeds without hanging',
  '#52 HTTP QUERY (RFC 10008): 303 redirect, Content-Location, ETag, and 304 Not Modified',
  '#53 HTTP QUERY (RFC 10008): OPTIONS/405 emit Allow + Accept-Query and unsupported type returns 415',
  '#5/#9 (F-02): ctx.set() headers survive an implicit empty response',
  '#5 (F-02): ctx.set() headers survive a redirect',
  '#6 Set-Cookie: an array sets multiple cookies and survives empty responses',
  '#6 Set-Cookie: a later array replaces the earlier one',
  '#7 content-type parity: json/send/html carry the shared media types (F-16)',
  '#8 redirect: default 302, Location set, text/plain body',
  '#9 empty response: status preserved, no body',
  '#10 body suppression: HEAD / 204 / 304 never carry a body',
  '#10 (F-03): HEAD carries a Content-Length equal to the equivalent GET body length',
  '#12 error propagation: HttpError exposes status+message; unknown → 500, no leak',
  '#5/#12 serialization failure: a body JSON cannot represent is answered, never left empty',
  '#5/#12 serialization failure: a body that serializes to nothing is rejected, not sent as 200',
  '#12 the error path answers when the error handler writes nothing',
  '#12 the error path answers when the error handler itself throws',
  '#12 mounted route async throw restores ctx.path before setErrorHandler observes it',
  '#12 hung async setErrorHandler settles with 504 when handlerTimeout504 is enabled',
  '#12 an error status that nothing wrote is answered with the framework body',
  '#12 a success status that nothing wrote stays the documented empty response',
  '#16 an entry point built before the application booted still routes a declared route (F-02)',
  '#16 an entry point built before the application booted answers 404 for an unrouted path (F-02)',
  '#12 a routed miss answers the exact framework 404 body on every adapter',
  '#12 (F-V07, F-V08): a malformed JSON body answers one error body on every adapter',
  '#12 (F-V09): the rejecting policy answers 415 for an unparsed content type before the handler runs',
  '#12 the default policy leaves an unparsed content type to the handler, as it always has',
  '#29 middleware: a header written after the handler responds reaches the client',
  '#48 a numeric status applies to the response',
  '#48 an options status applies to the response',
  '#48 an explicit status beats a previously assigned status',
  '#48 an omitted status keeps the carried status',
  '#48 every response helper accepts an explicit status',
  '#48 the effective status is visible to post-handler middleware',
  '#48 an invalid status is rejected before commit and the error handler answers',
  '#48 supplied headers merge, override and accumulate',
  '#48 an array header replaces the field then appends',
  '#48 a supplied Content-Type overrides the helper media type',
  '#48 a supplied Content-Length is rejected before commit',
  '#48 an invalid header name is rejected before commit',
  '#48 supplied headers survive a bodyless status',
  '#48 204 and 304 supplied as numbers suppress the body',
  '#48 HEAD stays bodyless with an explicit status',
  '#48 a helper call after the response was committed changes nothing',
  '#49 return settlement: a returned array answers as JSON',
  '#49 return settlement: a returned Response keeps status, headers and body',
  '#13 timeout: every server/edge/serverless adapter races the handler and returns 504, cancelling via ctx.signal (F-04/F-08)',
  '#30 timeout: a response the handler already committed outlives the handler timeout',
  '#31 multipart: preserves multipart/form-data boundary header and raw payload bytes',
  '#32 compression: preserves Accept-Encoding negotiation and Content-Encoding/Vary response headers',
  '#33 middleware: a body rewritten after the handler is the body the client receives',
  '#15 abort: ctx.signal fires when the transport aborts mid-request',
  '#19 client IP: same precedence + validation across adapters (F-11)',
  '#19 client IP: untrusted proxy headers are ignored on every adapter (HP-1 parity)',
  '#19 client IP: Cloudflare cf-connecting-ip precedence is honored only by edge drivers without a platform peer',
  '#17 ctx.next(): tail next() is a resolved no-op (last middleware may await it, then respond)',
  '#17 ctx.next(): a downstream rejection propagates to an awaiting upstream middleware',
  '#25 real listener: a request read from a socket is answered and framed',
  '#60 stream: readable stream completes multi-chunk delivery without truncating or stalling',
  '#20 cookies: uninitialized ctx.cookies throws the diagnostic on every adapter',
  '#21 cookies: activation parses the Cookie header identically',
  '#22 cookies: set() accumulates multiple Set-Cookie headers',
  '#23 cookies: delete() emits an expiring cookie with matching scope',
  '#24 cookies: read-after-write is visible in the same request',
  '#54 telemetry: route-template normalization & 404 UNMATCHED cardinality',
  '#55 telemetry: aborted stream resets inFlight === 0',
  '#56 telemetry: fail-closed baggage & sensitive header redaction',
  '#57 telemetry: W3C traceparent propagation & injectTraceHeaders',
  '#59 telemetry: synchronous throw settles telemetry and resets inFlight === 0',
  '#58 telemetry: waitUntil flush on Web/Edge adapters'
] as const;

export const EXPECTED_CONFORMANCE_SCENARIO_COUNT = EXPECTED_CONFORMANCE_SCENARIO_IDS.length;

export const CONFORMANCE_MANIFEST_HASH = computeConformanceManifestHash(
  EXPECTED_CONFORMANCE_SCENARIO_IDS
);

export function defineConformanceSuite(
  driver: ConformanceDriver,
  options?: ConformanceSuiteOptions
): void {
  defineRequestConformance(driver, options);
  defineResponseConformance(driver, options);
  defineRuntimeConformance(driver);
  defineCookieConformance(driver);
  defineObservabilityConformance(driver);
}
