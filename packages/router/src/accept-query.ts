import { NEXTRUSH_ERROR_BRAND } from '@nextrush/errors/structured';
import { hasCtlChar as hasControlChars } from '@nextrush/http-codec/text';
import { ROUTE_METADATA } from '@nextrush/stage-meta';
import type {
  Context,
  MetadataContribution,
  Middleware,
  Next,
  NextRushDiagnosticError,
  NextRushErrorEnvelope,
} from '@nextrush/types';
import {
  ACCEPT_QUERY_FACTORY,
  ACCEPT_QUERY_GUARD,
  ACCEPT_QUERY_OPTIONS,
  type AcceptQueryOptions,
} from './accept-query-symbols';
import { buildRouterErrorEnvelope, createRouterTypeError } from './errors';

export { ACCEPT_QUERY_GUARD, ACCEPT_QUERY_OPTIONS, type AcceptQueryOptions };

const MEDIA_TYPE_RE =
  /^(?:\*\/\*|[!#$%&'+\-.^_`|~0-9a-z]+\/(?:\*|[!#$%&'+\-.^_`|~0-9a-z]+))$/;

export class UnsupportedQueryMediaTypeError extends Error implements NextRushDiagnosticError {
  declare readonly [NEXTRUSH_ERROR_BRAND]: true;
  readonly status = 415;
  readonly statusCode = 415;
  readonly code = 'UNSUPPORTED_QUERY_MEDIA_TYPE';
  readonly expose = true;
  readonly isHttpError = true;
  readonly severity = 'error' as const;
  readonly retryable = false;
  readonly fix: string;
  readonly details: { readonly acceptedMediaTypes: readonly string[] };

  constructor(message: string, acceptedMediaTypes: readonly string[]) {
    super(message);
    this.name = 'UnsupportedQueryMediaTypeError';
    Object.defineProperty(this, NEXTRUSH_ERROR_BRAND, { value: true });
    this.details = Object.freeze({ acceptedMediaTypes });
    this.fix = `Send a Content-Type header matching one of: ${acceptedMediaTypes.join(', ')}`;
  }

  toJSON(): NextRushErrorEnvelope & {
    readonly details: { readonly acceptedMediaTypes: readonly string[] };
  } {
    return buildRouterErrorEnvelope(this) as NextRushErrorEnvelope & {
      readonly details: { readonly acceptedMediaTypes: readonly string[] };
    };
  }
}

function normalizeMediaType(raw: unknown): string {
  if (typeof raw !== 'string' || hasControlChars(raw)) {
    throw createRouterTypeError(
      'acceptQuery() media types must be non-empty RFC 9110 tokens (e.g. "application/json")',
      {
        code: 'NR_RTR_INVALID_ACCEPT_QUERY',
        fix: 'Pass valid RFC 9110 media type strings like "application/json" to acceptQuery([...]).',
      }
    );
  }
  const semiIdx = raw.indexOf(';');
  const base = (semiIdx === -1 ? raw : raw.slice(0, semiIdx)).trim().toLowerCase();
  if (!MEDIA_TYPE_RE.test(base)) {
    throw createRouterTypeError(
      `acceptQuery() received invalid media type "${raw}". Expected "type/subtype" (e.g. "application/json").`,
      {
        code: 'NR_RTR_INVALID_ACCEPT_QUERY',
        fix: 'Use a "type/subtype" media type string without parameters or control characters.',
        details: { received: raw },
      }
    );
  }
  return base;
}

function matchesAcceptedMediaType(actual: string, allowed: readonly string[]): boolean {
  const actualSlash = actual.indexOf('/');
  if (actualSlash <= 0 || actualSlash === actual.length - 1) return false;
  const actualType = actual.slice(0, actualSlash);

  for (const pattern of allowed) {
    if (pattern === '*/*' || pattern === actual) return true;
    if (pattern.endsWith('/*')) {
      const patternType = pattern.slice(0, -2);
      if (patternType === actualType) return true;
    }
  }
  return false;
}

function readHeaderValue(ctx: Context, field: string): string | undefined {
  if (typeof ctx.get === 'function') {
    const val = ctx.get(field);
    return typeof val === 'string' ? val : undefined;
  }
  const headers = ctx.headers as Readonly<Record<string, string | string[] | undefined>> | undefined;
  const raw = headers !== undefined ? headers[field] : undefined;
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) return raw[0];
  return undefined;
}

function isEmptyBodyWithoutContentType(ctx: Context): boolean {
  const transferEncoding = readHeaderValue(ctx, 'transfer-encoding');
  if (transferEncoding !== undefined && transferEncoding.trim().length > 0) {
    return false;
  }

  const contentLengthHeader = readHeaderValue(ctx, 'content-length');
  if (contentLengthHeader !== undefined) {
    return contentLengthHeader.trim() === '0';
  }

  const bodySource = (ctx as { bodySource?: { contentLength?: number } }).bodySource;
  if (bodySource?.contentLength !== undefined && bodySource.contentLength > 0) {
    return false;
  }

  const rawReq = (ctx as { raw?: { req?: { body?: unknown } } }).raw?.req;
  if (rawReq !== undefined && 'body' in rawReq && rawReq.body !== null && rawReq.body !== undefined) {
    return false;
  }

  if (Object.hasOwn(ctx, 'body')) {
    const rawBody = (ctx as { body?: unknown }).body;
    if (rawBody !== undefined && rawBody !== null && rawBody !== '') {
      return false;
    }
  }

  return true;
}

export function createAcceptQueryGuard(
  normalizedTypes: readonly string[],
  options: AcceptQueryOptions = {}
): Middleware {
  const frozenTypes = Object.freeze([...normalizedTypes]);
  const headerValue = frozenTypes.join(', ');
  const allowEmptyBody = options.allowEmptyBody === true;

  const middleware: Middleware = (ctx: Context, next: Next): void | Promise<void> => {
    if (ctx.method !== 'QUERY') {
      return next();
    }

    ctx.set('Accept-Query', headerValue);
    const rawContentType = readHeaderValue(ctx, 'content-type');
    const semiIdx = rawContentType ? rawContentType.indexOf(';') : -1;
    const actualMediaType = rawContentType
      ? (semiIdx === -1 ? rawContentType : rawContentType.slice(0, semiIdx)).trim().toLowerCase()
      : '';

    if (actualMediaType.length === 0) {
      if (allowEmptyBody && isEmptyBodyWithoutContentType(ctx)) {
        return next();
      }
      throw new UnsupportedQueryMediaTypeError(
        `Missing Content-Type header for QUERY request. Accepted media types: ${headerValue}`,
        frozenTypes
      );
    }

    if (!matchesAcceptedMediaType(actualMediaType, frozenTypes)) {
      throw new UnsupportedQueryMediaTypeError(
        `Unsupported Content-Type "${actualMediaType}" for QUERY request. Accepted media types: ${headerValue}`,
        frozenTypes
      );
    }

    return next();
  };

  Object.defineProperty(middleware, ROUTE_METADATA, {
    value: { acceptQuery: frozenTypes } satisfies MetadataContribution,
    enumerable: false,
  });
  Object.defineProperty(middleware, ACCEPT_QUERY_GUARD, {
    value: true,
    enumerable: false,
  });
  Object.defineProperty(middleware, ACCEPT_QUERY_OPTIONS, {
    value: { allowEmptyBody } satisfies AcceptQueryOptions,
    enumerable: false,
  });
  Object.defineProperty(middleware, ACCEPT_QUERY_FACTORY, {
    value: createAcceptQueryGuard,
    enumerable: false,
  });

  return middleware;
}

export function acceptQuery(
  mediaTypes: readonly string[],
  options?: AcceptQueryOptions
): Middleware {
  if (!Array.isArray(mediaTypes) || mediaTypes.length === 0) {
    throw createRouterTypeError(
      'acceptQuery() requires a non-empty array of media types (e.g. ["application/json"])',
      {
        code: 'NR_RTR_INVALID_ACCEPT_QUERY',
        fix: 'Pass a non-empty string[] of media types to acceptQuery([...]).',
      }
    );
  }

  const normalized: string[] = [];
  for (const entry of mediaTypes) {
    const mt = normalizeMediaType(entry);
    if (!normalized.includes(mt)) normalized.push(mt);
  }

  return createAcceptQueryGuard(normalized, options);
}
