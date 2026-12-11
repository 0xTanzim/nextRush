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

function definedOnly<T extends object>(value: T): T {
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  return Object.fromEntries(entries) as T;
}

function causeChainOf(error: Error): readonly ErrorChainEntry[] {
  const cause = (error as { cause?: unknown }).cause;
  return cause === undefined ? [] : unwrapErrorChain(cause);
}

function redactedNextRushEnvelope(error: NextRushError): NextRushErrorEnvelope {
  return definedOnly({
    schema: SCHEMA,
    error: error.name,
    code: error.code,
    message: INTERNAL_MESSAGE,
    status: error.status,
    severity: error.severity,
    retryable: error.retryable,
    requestId: error.requestId,
    traceId: error.traceId,
    timestamp: error.timestamp,
  });
}

function nextRushEnvelope(error: NextRushError, options: ErrorEnvelopeOptions): NextRushErrorEnvelope {
  const failClosed = options.isProduction === true && error.status >= 500;
  if (!error.expose || failClosed) return redactedNextRushEnvelope(error);
  return error.toJSON() as unknown as NextRushErrorEnvelope;
}

function plainEnvelope(error: Error, status: number): NextRushErrorEnvelope {
  const expose = status < 500;
  const causeChain = expose ? causeChainOf(error) : [];
  return definedOnly({
    schema: SCHEMA,
    error: expose ? error.name : getHttpStatusMessage(status),
    code: resolveErrorCode(error, status),
    message: expose ? error.message : INTERNAL_MESSAGE,
    status,
    causeChain: causeChain.length > 0 ? causeChain : undefined,
  });
}

function withTraceId(envelope: NextRushErrorEnvelope, traceId: string | undefined): NextRushErrorEnvelope {
  if (envelope.traceId !== undefined || traceId === undefined) return envelope;
  return { ...envelope, traceId };
}

export function toErrorEnvelope(error: unknown, options: ErrorEnvelopeOptions = {}): NextRushErrorEnvelope {
  const source = toError(error);
  const envelope = isNextRushError(source)
    ? nextRushEnvelope(source, options)
    : plainEnvelope(source, getErrorStatus(source));
  return withTraceId(envelope, options.traceId);
}

function truncateMessage(message: string): string {
  if (message.length <= MAX_OPERATOR_MESSAGE_LENGTH) return message;
  return `${message.slice(0, MAX_OPERATOR_MESSAGE_LENGTH - 3)}...`;
}

function fnv1a32(input: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function topFrameOf(error: Error): string {
  const frame = (error.stack ?? '').split('\n').find((line) => line.trimStart().startsWith('at '));
  return (frame ?? '').replace(/:\d+/g, '').trim();
}

function fingerprintOf(error: Error, code: string, status: number, context: OperatorErrorContext): string {
  return fnv1a32(
    [error.name, code, String(status), context.stage ?? '', context.routePattern ?? '', topFrameOf(error)].join('|')
  );
}

export function toOperatorErrorRecord(error: unknown, context: OperatorErrorContext = {}): OperatorErrorRecord {
  const source = toError(error);
  const nextRush = isNextRushError(source) ? source : undefined;
  const status = nextRush !== undefined ? nextRush.status : getErrorStatus(source);
  const code = nextRush !== undefined ? nextRush.code : resolveErrorCode(source, status);
  const causeChain = causeChainOf(source);
  return definedOnly({
    schema: SCHEMA,
    error: source.name,
    code,
    message: truncateMessage(source.message),
    status,
    fix: nextRush?.fix,
    hint: nextRush?.hint,
    docs: nextRush?.docs,
    severity: nextRush?.severity,
    retryable: nextRush?.retryable,
    requestId: nextRush?.requestId,
    traceId: nextRush?.traceId ?? context.traceId,
    timestamp: nextRush?.timestamp,
    causeChain: causeChain.length > 0 ? causeChain : undefined,
    fingerprint: fingerprintOf(source, code, status, context),
    stage: context.stage,
    method: context.method,
    routePattern: context.routePattern,
  });
}
