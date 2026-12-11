import { MIDDLEWARE_META, hdrBit, RESOLVED_PROMISE, SET_TRUSTED_HEADERS, type Middleware as NextrushMiddleware } from '@nextrush/types';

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

type TrustedHeadersFn = (
  names: readonly string[],
  values: readonly string[],
  mask?: number
) => void;

function isTrustedHeaderName(name: string): boolean {
  const low = name.toLowerCase();
  return low !== 'content-type' && low !== 'content-length' && low !== 'set-cookie';
}

const ERROR_BRAND = Symbol.for('nextrush.error.v1');

class RequestIdConfigError extends Error {
  readonly code: string;
  readonly status: number;
  readonly [ERROR_BRAND] = true;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = 'RequestIdConfigError';
    this.code = code;
    this.status = status;
  }

  toJSON(): Record<string, unknown> {
    return {
      schema: 'nextrush.error.v1',
      error: this.code,
      code: this.code,
      message: this.message,
      status: this.status,
    };
  }
}

function validateHeaderName(name: string): void {
  if (!HEADER_TOKEN_PATTERN.test(name)) {
    throw new RequestIdConfigError(
      'REQUEST_ID_INVALID_HEADER',
      `[@nextrush/request-id] Invalid header name: "${name}". Header names must be valid HTTP tokens.`
    );
  }
}

function validateStateKey(key: string): void {
  if (DANGEROUS_KEYS.has(key)) {
    throw new RequestIdConfigError(
      'REQUEST_ID_UNSAFE_STATE_KEY',
      `[@nextrush/request-id] Unsafe stateKey: "${key}". This key could cause prototype pollution.`
    );
  }
}

export function requestId(options: RequestIdOptions = {}): NextrushMiddleware {
  const {
    header = DEFAULT_HEADER,
    generator = defaultGenerator,
    trustIncoming = false,
    validator = defaultValidator,
    maxLength = DEFAULT_MAX_LENGTH,
    stateKey = DEFAULT_STATE_KEY,
    exposeHeader = true,
  } = options;

  validateHeaderName(header);
  validateStateKey(stateKey);

  const isDefaultGen = generator === defaultGenerator;
  if (isDefaultGen && typeof globalThis.crypto?.randomUUID !== 'function') {
    throw new RequestIdConfigError(
      'REQUEST_ID_MISSING_GENERATOR',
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

  const tag = (mw: NextrushMiddleware): NextrushMiddleware => {
    Object.defineProperty(mw, MIDDLEWARE_META, {
      value: { name: 'requestId', category: 'observability' },
      enumerable: false,
    });
    return mw;
  };

  if (!trustIncoming) {
    if (!exposeHeader) {
      return tag(((ctx: RequestIdContext, next?: () => Promise<void>): Promise<void> => {
        ctx.state[stateKey] = nextId();
        return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
      }) as unknown as NextrushMiddleware);
    }
    return tag(((ctx: RequestIdContext, next?: () => Promise<void>): Promise<void> => {
      const id = nextId();
      ctx.state[stateKey] = id;
      setRequestIdHeader(ctx, id);
      return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
    }) as unknown as NextrushMiddleware);
  }

  return tag(((ctx: RequestIdContext, next?: () => Promise<void>): Promise<void> => {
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
  }) as unknown as NextrushMiddleware);
}

export function correlationId(options: CorrelationIdOptions = {}): NextrushMiddleware {
  return requestId({
    ...options,
    header: CORRELATION_HEADER,
    stateKey: CORRELATION_STATE_KEY,
  });
}

export function traceId(options: TraceIdOptions = {}): NextrushMiddleware {
  return requestId({
    ...options,
    header: TRACE_HEADER,
    stateKey: TRACE_STATE_KEY,
  });
}
