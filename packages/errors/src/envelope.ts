import { NEXTRUSH_ERROR_BRAND, type NextRushErrorEnvelope, type OperatorErrorRecord } from '@nextrush/types';
import { NextRushError, getHttpStatusMessage } from './base';
import { resolveErrorCode } from './codes';
import { getErrorStatus, toError, unwrapErrorChain, type ErrorChainEntry } from './coerce';

const SCHEMA = 'nextrush.error.v1' as const;
const INTERNAL_MESSAGE = 'Internal Server Error';
const MAX_OPERATOR_MESSAGE_LENGTH = 512;
const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export interface ErrorEnvelopeOptions {
  readonly isProduction?: boolean;
  readonly traceId?: string;
}

export interface OperatorErrorContext {
  readonly stage?: string;
  readonly method?: string;
  readonly routePattern?: string;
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
type MutableOperatorRecord = { -readonly [K in keyof OperatorErrorRecord]: OperatorErrorRecord[K] };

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

function nextRushEnvelope(error: NextRushError, options: ErrorEnvelopeOptions): NextRushErrorEnvelope {
  const isProd = options.isProduction === true;
  const failClosed = isProd && error.status >= 500;
  if (!error.expose || failClosed) return redactedNextRushEnvelope(error);
  const raw: unknown = error.toJSON();
  let json: Record<string, unknown>;
  if (isCanonicalEnvelope(raw)) {
    json = { ...raw };
  } else {
    json = baseNextRushEnvelope(error) as unknown as Record<string, unknown>;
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

function plainEnvelope(error: Error, status: number, options: ErrorEnvelopeOptions): NextRushErrorEnvelope {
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

function withTraceId(envelope: NextRushErrorEnvelope, traceId: string | undefined): NextRushErrorEnvelope {
  if (envelope.traceId !== undefined || traceId === undefined) return envelope;
  return { ...envelope, traceId };
}

export function toErrorEnvelope(error: unknown, options: ErrorEnvelopeOptions = {}): NextRushErrorEnvelope {
  const source = toError(error);
  const envelope = isNextRushError(source)
    ? nextRushEnvelope(source, options)
    : plainEnvelope(source, getErrorStatus(source), options);
  return withTraceId(envelope, options.traceId);
}

function truncateMessage(message: string): string {
  if (message.length <= MAX_OPERATOR_MESSAGE_LENGTH) return message;
  return `${message.slice(0, MAX_OPERATOR_MESSAGE_LENGTH - 3)}...`;
}

function fnv1a32Parts(parts: readonly string[]): string {
  let hash = FNV_OFFSET_BASIS;
  for (let p = 0; p < parts.length; p++) {
    if (p > 0) {
      hash ^= 0x7c;
      hash = Math.imul(hash, FNV_PRIME) >>> 0;
    }
    const part = parts[p]!;
    for (let i = 0; i < part.length; i++) {
      hash ^= part.charCodeAt(i);
      hash = Math.imul(hash, FNV_PRIME) >>> 0;
    }
  }
  return hash.toString(16).padStart(8, '0');
}

function topFrameOf(error: Error): string {
  const stack = error.stack ?? '';
  let start = 0;
  while (start <= stack.length) {
    const nl = stack.indexOf('\n', start);
    const line = nl === -1 ? stack.slice(start) : stack.slice(start, nl);
    const trimmed = line.trimStart();
    if (trimmed.startsWith('at ')) {
      let out = '';
      let segStart = 0;
      let i = trimmed.indexOf(':');
      while (i !== -1) {
        const next = trimmed[i + 1];
        if (next !== undefined && next >= '0' && next <= '9') {
          out += trimmed.slice(segStart, i);
          i++;
          let digit = trimmed[i];
          while (digit !== undefined && digit >= '0' && digit <= '9') {
            i++;
            digit = trimmed[i];
          }
          segStart = i;
        } else {
          i++;
        }
        i = trimmed.indexOf(':', i);
      }
      if (segStart > 0) out += trimmed.slice(segStart);
      else out = trimmed;
      return out.trim();
    }
    if (nl === -1) break;
    start = nl + 1;
  }
  return '';
}

function fingerprintOf(error: Error, code: string, status: number, context: OperatorErrorContext): string {
  return fnv1a32Parts([
    error.name,
    code,
    String(status),
    context.stage ?? '',
    context.routePattern ?? '',
    topFrameOf(error),
  ]);
}

export function toOperatorErrorRecord(error: unknown, context: OperatorErrorContext = {}): OperatorErrorRecord {
  const source = toError(error);
  const nextRush = isNextRushError(source) ? source : undefined;
  const status = nextRush !== undefined ? nextRush.status : getErrorStatus(source);
  const code = nextRush !== undefined ? nextRush.code : resolveErrorCode(source, status);
  const causeChain = causeChainOf(source);
  const out: MutableOperatorRecord = {
    schema: SCHEMA,
    error: source.name,
    code,
    message: truncateMessage(source.message),
    status,
    fingerprint: fingerprintOf(source, code, status, context),
  };
  if (nextRush?.fix !== undefined) out.fix = nextRush.fix;
  if (nextRush?.hint !== undefined) out.hint = nextRush.hint;
  if (nextRush?.docs !== undefined) out.docs = nextRush.docs;
  if (nextRush?.severity !== undefined) out.severity = nextRush.severity;
  if (nextRush?.retryable !== undefined) out.retryable = nextRush.retryable;
  if (nextRush?.requestId !== undefined) out.requestId = nextRush.requestId;
  const traceId = nextRush?.traceId ?? context.traceId;
  if (traceId !== undefined) out.traceId = traceId;
  if (nextRush?.timestamp !== undefined) out.timestamp = nextRush.timestamp;
  if (causeChain.length > 0) out.causeChain = causeChain;
  if (context.stage !== undefined) out.stage = context.stage;
  if (context.method !== undefined) out.method = context.method;
  if (context.routePattern !== undefined) out.routePattern = context.routePattern;
  return out;
}
