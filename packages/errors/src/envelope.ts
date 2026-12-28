import type { NextRushErrorEnvelope } from '@nextrush/types';
import { NEXTRUSH_ERROR_BRAND } from './structured';
import type { NextRushError } from './base';
import { getHttpStatusMessage } from './status';
import { resolveErrorCode } from './codes';
import { getErrorStatus, toError, unwrapErrorChain, type ErrorChainEntry } from './coerce';

const SCHEMA = 'nextrush.error.v1' as const;
const INTERNAL_MESSAGE = 'Internal Server Error';

export interface ErrorEnvelopeOptions {
  readonly isProduction?: boolean;
  readonly traceId?: string;
}

export function isNextRushError(value: unknown): value is NextRushError {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Partial<Record<symbol, unknown>>)[NEXTRUSH_ERROR_BRAND] === true
  );
}

function causeChainOf(error: Error): readonly ErrorChainEntry[] {
  const cause = (error as { cause?: unknown }).cause;
  return cause === undefined ? [] : unwrapErrorChain(cause);
}

type MutableEnvelope = { -readonly [K in keyof NextRushErrorEnvelope]: NextRushErrorEnvelope[K] };

function redactedNextRushEnvelope(error: NextRushError): NextRushErrorEnvelope {
  const out: MutableEnvelope = {
    schema: SCHEMA,
    error: error.name,
    code: error.code,
    message: INTERNAL_MESSAGE,
    status: error.status,
  };
  if (error.severity !== undefined) out.severity = error.severity;
  if (error.retryable !== undefined) out.retryable = error.retryable;
  if (error.requestId !== undefined) out.requestId = error.requestId;
  if (error.traceId !== undefined) out.traceId = error.traceId;
  if (error.timestamp !== undefined) out.timestamp = error.timestamp;
  return out;
}

function isCanonicalEnvelope(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    record.schema === SCHEMA &&
    typeof record.error === 'string' &&
    typeof record.code === 'string' &&
    typeof record.message === 'string' &&
    typeof record.status === 'number' &&
    Number.isInteger(record.status)
  );
}

function baseNextRushEnvelope(error: NextRushError): MutableEnvelope {
  const out: MutableEnvelope = {
    schema: SCHEMA,
    error: error.name,
    code: error.code,
    message: error.message,
    status: error.status,
  };
  if (error.severity !== undefined) out.severity = error.severity;
  if (error.retryable !== undefined) out.retryable = error.retryable;
  if (error.requestId !== undefined) out.requestId = error.requestId;
  if (error.traceId !== undefined) out.traceId = error.traceId;
  if (error.timestamp !== undefined) out.timestamp = error.timestamp;
  if (error.fix !== undefined) out.fix = error.fix;
  if (error.hint !== undefined) out.hint = error.hint;
  if (error.docs !== undefined) out.docs = error.docs;
  return out;
}

function nextRushEnvelope(
  error: NextRushError,
  options: ErrorEnvelopeOptions
): NextRushErrorEnvelope {
  const isProd = options.isProduction === true;
  const failClosed = isProd && error.status >= 500;
  if (!error.expose || failClosed) return redactedNextRushEnvelope(error);
  const raw: unknown = error.toJSON();
  let json: Record<string, unknown>;
  if (isCanonicalEnvelope(raw)) {
    json = { ...raw };
  } else {
    json = baseNextRushEnvelope(error);
    if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
      const record = raw as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        if (
          key === 'schema' ||
          key === 'error' ||
          key === 'code' ||
          key === 'message' ||
          key === 'status' ||
          key === '__proto__' ||
          key === 'constructor' ||
          key === 'prototype'
        ) {
          continue;
        }
        if (record[key] !== undefined) {
          json[key] = record[key];
        }
      }
    }
  }
  if (isProd) {
    delete json.cause;
    delete json.causeChain;
  }
  return json as unknown as NextRushErrorEnvelope;
}

function plainEnvelope(
  error: Error,
  status: number,
  options: ErrorEnvelopeOptions
): NextRushErrorEnvelope {
  const expose = status < 500;
  const includeCauses = expose && options.isProduction !== true;
  const causeChain = includeCauses ? causeChainOf(error) : [];
  const out: MutableEnvelope = {
    schema: SCHEMA,
    error: expose ? error.name : getHttpStatusMessage(status),
    code: resolveErrorCode(error, status),
    message: expose ? error.message : INTERNAL_MESSAGE,
    status,
  };
  if (causeChain.length > 0) out.causeChain = causeChain;
  return out;
}

function withTraceId(
  envelope: NextRushErrorEnvelope,
  traceId: string | undefined
): NextRushErrorEnvelope {
  if (envelope.traceId !== undefined || traceId === undefined) return envelope;
  return { ...envelope, traceId };
}

export function toErrorEnvelope(
  error: unknown,
  options: ErrorEnvelopeOptions = {}
): NextRushErrorEnvelope {
  const source = toError(error);
  const envelope = isNextRushError(source)
    ? nextRushEnvelope(source, options)
    : plainEnvelope(source, getErrorStatus(source), options);
  return withTraceId(envelope, options.traceId);
}
