/**
 * @nextrush/request-id - Middleware
 *
 * Request ID middleware implementations.
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Middleware as NextrushMiddleware } from '@nextrush/types';

import {
  CORRELATION_HEADER,
  CORRELATION_STATE_KEY,
  DEFAULT_HEADER,
  DEFAULT_MAX_LENGTH,
  DEFAULT_STATE_KEY,
  TRACE_HEADER,
  TRACE_STATE_KEY,
  defaultGenerator,
} from './constants';
import type {
  CorrelationIdOptions,
  RequestIdContext,
  RequestIdOptions,
  TraceIdOptions,
} from './types';
import { defaultValidator, isValidUuid, validateId } from './validation';

const NATIVE_RANDOM_UUID =
  typeof globalThis.crypto?.randomUUID === 'function' ? globalThis.crypto.randomUUID : undefined;

const HEADER_TOKEN_PATTERN = /^[!#$%&'*+.^_`|~\w-]+$/;
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const SET_TRUSTED_HEADERS = Symbol.for('nr.th');

type TrustedHeadersFn = (
  names: readonly string[],
  values: readonly string[],
  mask?: number
) => void;

function hdrBit(field: string): number {
  return 1 << (((field.length * 7) ^ (field.charCodeAt(0) | 32)) & 31);
}

function isTrustedHeaderName(name: string): boolean {
  const low = name.toLowerCase();
  return low !== 'content-type' && low !== 'content-length' && low !== 'set-cookie';
}

function validateHeaderName(name: string): void {
  if (!HEADER_TOKEN_PATTERN.test(name)) {
    throw new Error(
      `[@nextrush/request-id] Invalid header name: "${name}". Header names must be valid HTTP tokens.`
    );
  }
}

function validateStateKey(key: string): void {
  if (DANGEROUS_KEYS.has(key)) {
    throw new Error(
      `[@nextrush/request-id] Unsafe stateKey: "${key}". This key could cause prototype pollution.`
    );
  }
}

/**
 * Creates request ID middleware for request tracking and correlation.
 *
 * Generates unique identifiers for each request using crypto.randomUUID().
 * Supports trusting incoming IDs from upstream services with validation.
 *
 * @param options - Configuration options
 * @returns Middleware function
 *
 * @example Basic usage
 * ```ts
 * import { requestId } from '@nextrush/request-id';
 *
 * app.use(requestId());
 * // Request: (no header)
 * // Response: X-Request-Id: 550e8400-e29b-41d4-a716-446655440000
 * ```
 *
 * @example Trusting upstream IDs
 * ```ts
 * app.use(requestId({ trustIncoming: true }));
 * // Request: X-Request-Id: upstream-id-123
 * // Response: X-Request-Id: upstream-id-123 (validated and passed through)
 * ```
 *
 * @example Custom generator
 * ```ts
 * app.use(requestId({
 *   generator: () => `req-${Date.now()}-${Math.random().toString(36).slice(2)}`
 * }));
 * ```
 *
 * @example Access in handlers
 * ```ts
 * app.use(requestId());
 *
 * app.get('/api/data', (ctx) => {
 *   const id = ctx.state.requestId;
 *   console.log(`Processing request ${id}`);
 *   ctx.json({ requestId: id });
 * });
 * ```
 */
export function requestId(options: RequestIdOptions = {}): NextrushMiddleware {
  const {
    header = DEFAULT_HEADER,
    generator = defaultGenerator,
    /**
     * When `true`, the middleware accepts valid incoming request IDs from
     * the client header. Defaults to `false` for secure-by-default behavior.
     * Enable for internal services behind trusted proxies.
     */
    trustIncoming = false,
    validator = defaultValidator,
    maxLength = DEFAULT_MAX_LENGTH,
    stateKey = DEFAULT_STATE_KEY,
    exposeHeader = true,
  } = options;

  // One-time config validation (not per-request)
  validateHeaderName(header);
  validateStateKey(stateKey);

  const isDefaultGen = generator === defaultGenerator;
  if (isDefaultGen && typeof globalThis.crypto?.randomUUID !== 'function') {
    throw new Error(
      '[@nextrush/request-id] crypto.randomUUID is not available in this runtime. ' +
        'Provide a custom generator function.'
    );
  }

  const canSkipGenValidation =
    isDefaultGen && maxLength >= 36 && NATIVE_RANDOM_UUID !== undefined;
  const isDefaultValidator = validator === defaultValidator && maxLength >= 36;
  const headerLower = trustIncoming ? header.toLowerCase() : '';
  const canBatchHeader = exposeHeader && isTrustedHeaderName(header);
  const headerArr = canBatchHeader ? ([header] as const) : undefined;
  const headerMask = canBatchHeader ? hdrBit(header) : 0;

  const setRequestIdHeader = (ctx: RequestIdContext, id: string): void => {
    if (headerArr !== undefined) {
      const batch = (ctx as unknown as Record<symbol, TrustedHeadersFn | undefined>)[
        SET_TRUSTED_HEADERS
      ];
      if (batch !== undefined) {
        batch.call(ctx, headerArr, [id], headerMask);
        return;
      }
    }
    ctx.set(header, id);
  };

  const nextId = (): string => {
    if (canSkipGenValidation && globalThis.crypto.randomUUID === NATIVE_RANDOM_UUID) {
      return globalThis.crypto.randomUUID();
    }
    const generated = generator();
    return validateId(generated, maxLength) ? generated : defaultGenerator();
  };

  if (!trustIncoming) {
    if (!exposeHeader) {
      return ((ctx: RequestIdContext, next?: () => Promise<void>): Promise<void> => {
        ctx.state[stateKey] = nextId();
        return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
      }) as unknown as NextrushMiddleware;
    }
    return ((ctx: RequestIdContext, next?: () => Promise<void>): Promise<void> => {
      const id = nextId();
      ctx.state[stateKey] = id;
      setRequestIdHeader(ctx, id);
      return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
    }) as unknown as NextrushMiddleware;
  }

  return ((ctx: RequestIdContext, next?: () => Promise<void>): Promise<void> => {
    let id: string | undefined;
    const incoming = ctx.get(headerLower);
    if (incoming !== undefined && incoming !== '') {
      const isValid = isDefaultValidator
        ? isValidUuid(incoming)
        : validateId(incoming, maxLength) && validator(incoming);
      if (isValid) {
        id = incoming;
      }
    }

    if (id === undefined) {
      id = nextId();
    }

    ctx.state[stateKey] = id;

    if (exposeHeader) {
      setRequestIdHeader(ctx, id);
    }

    return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
  }) as unknown as NextrushMiddleware;
}

/**
 * Correlation ID middleware for distributed tracing.
 *
 * Uses `X-Correlation-Id` header and stores in `ctx.state.correlationId`.
 * Useful for correlating requests across microservices.
 *
 * @param options - Configuration options
 * @returns Middleware function
 *
 * @example
 * ```ts
 * import { correlationId } from '@nextrush/request-id';
 *
 * app.use(correlationId());
 *
 * app.get('/api/data', (ctx) => {
 *   // Forward to downstream services
 *   const correlation = ctx.state.correlationId;
 *   await fetch(downstreamUrl, {
 *     headers: { 'X-Correlation-Id': correlation }
 *   });
 * });
 * ```
 */
export function correlationId(options: CorrelationIdOptions = {}): NextrushMiddleware {
  return requestId({
    ...options,
    header: CORRELATION_HEADER,
    stateKey: CORRELATION_STATE_KEY,
  });
}

/**
 * Trace ID middleware for distributed tracing.
 *
 * Uses `X-Trace-Id` header and stores in `ctx.state.traceId`.
 * Compatible with OpenTelemetry and other tracing systems.
 *
 * @param options - Configuration options
 * @returns Middleware function
 *
 * @example
 * ```ts
 * import { traceId } from '@nextrush/request-id';
 *
 * app.use(traceId());
 *
 * app.get('/api/data', (ctx) => {
 *   // Use trace ID for logging
 *   logger.info('Processing request', { traceId: ctx.state.traceId });
 * });
 * ```
 */
export function traceId(options: TraceIdOptions = {}): NextrushMiddleware {
  return requestId({
    ...options,
    header: TRACE_HEADER,
    stateKey: TRACE_STATE_KEY,
  });
}
