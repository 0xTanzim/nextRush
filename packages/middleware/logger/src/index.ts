export {
  addGlobalTransport,
  configure,
  createLogger,
  disableLogging,
  log,
  createBatchTransport,
  createFilteredTransport,
  createRateLimitedTransport,
  createContextMiddleware,
  getAsyncContext,
  runWithContext,
  type AsyncLogContext,
  type BatchTransport,
  type BatchTransportOptions,
  type GlobalLoggerConfig,
  type ILogger,
  type LogContext,
  type LogEntry,
  type Logger,
  type LoggerOptions,
  type LogLevel,
  type LogTransport,
  type NamespaceRateLimits,
  type PerformanceMetrics,
  type RateLimitOptions,
  type RateLimitStats,
  type RuntimeEnvironment,
  type RuntimeInfo,
  type SerializedError,
  type Timer,
} from '@nextrush/log';

import { describeThrown, isSafeCorrelationId, NextRushError, readActiveRequestId, toError } from '@nextrush/errors';
import { UNTRACEABLE_TRACE_ID } from '@nextrush/errors/structured';
import { createLogger, type ILogger, type LoggerOptions, type LogLevel } from '@nextrush/log';
import {
  OBSERVE_HANDLE_KEY,
  RESOLVED_PROMISE,
  stampMiddlewareMeta,
  TELEMETRY_CARRIER_KEY,
} from '@nextrush/stage-meta';
import type { Context, Middleware } from '@nextrush/types';

const REDACTED = '[REDACTED]';

const SENSITIVE_QUERY_KEYS = new Set([
  'password',
  'passwd',
  'secret',
  'token',
  'api_key',
  'apikey',
  'private_key',
  'access_key',
  'credential',
  'auth',
  'authorization',
  'jwt',
  'session',
  'cookie',
]);

interface TraceCorrelationFields {
  readonly trace_id: string;
  readonly span_id: string;
  readonly trace_flags: string;
}

function isSensitiveQueryKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (SENSITIVE_QUERY_KEYS.has(lower)) return true;
  return (
    lower.endsWith('_token') ||
    lower.endsWith('-token') ||
    lower.endsWith('.token') ||
    lower.endsWith('_secret') ||
    lower.endsWith('-secret') ||
    lower.endsWith('_key') ||
    lower.endsWith('-key')
  );
}

function isSensitiveQueryValue(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  if (
    val.startsWith('Bearer ') ||
    val.startsWith('bearer ') ||
    val.startsWith('sk_live_') ||
    val.startsWith('sk_test_') ||
    val.startsWith('ghp_') ||
    val.startsWith('xoxb-') ||
    val.includes('-----BEGIN ')
  ) {
    return true;
  }
  if (/AKIA[0-9A-Z]{16}/.test(val)) return true;
  if (val.startsWith('eyJ')) {
    const firstDot = val.indexOf('.');
    const secondDot = firstDot > 3 ? val.indexOf('.', firstDot + 1) : -1;
    if (secondDot > firstDot + 4 && val.slice(firstDot + 1, firstDot + 4) === 'eyJ') {
      return true;
    }
  }
  return false;
}

function redactQuery(query: unknown): Record<string, unknown> {
  const out = Object.create(null) as Record<string, unknown>;
  if (typeof query !== 'object' || query === null) return out;
  for (const [k, v] of Object.entries(query as Record<string, unknown>)) {
    if (isSensitiveQueryKey(k)) {
      out[k] = REDACTED;
    } else if (Array.isArray(v)) {
      const items: unknown[] = v;
      out[k] = items.map((item) => (isSensitiveQueryValue(item) ? REDACTED : item));
    } else if (isSensitiveQueryValue(v)) {
      out[k] = REDACTED;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function formatTraceFlags(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return (raw & 0xff).toString(16).padStart(2, '0');
  }
  if (typeof raw === 'string' && raw.length > 0) {
    return raw;
  }
  return '01';
}

function correlationFromTraceLike(raw: unknown): TraceCorrelationFields | undefined {
  let value = raw;
  if (typeof value === 'object' && value !== null) {
    const materialize = (value as { materialize?: () => unknown }).materialize;
    if (typeof materialize === 'function') {
      value = materialize.call(value);
    }
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const tc = value as {
    traceId?: unknown;
    spanId?: unknown;
    traceFlags?: unknown;
    trace_id?: unknown;
    span_id?: unknown;
    trace_flags?: unknown;
  };
  const traceId = typeof tc.traceId === 'string' ? tc.traceId : typeof tc.trace_id === 'string' ? tc.trace_id : undefined;
  const spanId = typeof tc.spanId === 'string' ? tc.spanId : typeof tc.span_id === 'string' ? tc.span_id : undefined;
  if (!traceId || !spanId || traceId === UNTRACEABLE_TRACE_ID) return undefined;
  return {
    trace_id: traceId,
    span_id: spanId,
    trace_flags: formatTraceFlags(tc.traceFlags ?? tc.trace_flags),
  };
}

function readTraceCorrelation(
  ctx: Context,
  app?: LoggerMiddlewareOptions['app'],
): TraceCorrelationFields | undefined {
  const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
  const carrier = rec[TELEMETRY_CARRIER_KEY];
  if (typeof carrier === 'object' && carrier !== null) {
    const fromCarrier = correlationFromTraceLike((carrier as { token?: { traceCtx?: unknown } }).token?.traceCtx);
    if (fromCarrier !== undefined) return fromCarrier;
  }

  if (app?.capabilities === undefined) return undefined;
  try {
    const handle = app.capabilities.get<{ logContext?: () => TraceCorrelationFields | undefined }>(OBSERVE_HANDLE_KEY);
    const lc = handle?.logContext?.();
    if (lc && typeof lc.trace_id === 'string' && typeof lc.span_id === 'string' && lc.trace_id !== UNTRACEABLE_TRACE_ID) {
      return {
        trace_id: lc.trace_id,
        span_id: lc.span_id,
        trace_flags: formatTraceFlags(lc.trace_flags),
      };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function readErrorStatus(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  try {
    const rec = err as { status?: unknown; statusCode?: unknown };
    if (typeof rec.status === 'number' && Number.isFinite(rec.status)) return rec.status;
    if (typeof rec.statusCode === 'number' && Number.isFinite(rec.statusCode)) return rec.statusCode;
  } catch {
    return undefined;
  }
  return undefined;
}

const LOG_TO_OTEL_SEVERITY: Record<LogLevel, string> = {
  trace: 'TRACE',
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARN',
  error: 'ERROR',
  fatal: 'FATAL',
};

function forwardToTelemetryLogSink(
  ctx: Context,
  level: LogLevel,
  message: string,
  attrs: Record<string, unknown>,
  err?: unknown,
  app?: LoggerMiddlewareOptions['app'],
): void {
  try {
    const carrier = (ctx as unknown as Partial<Record<symbol, { readonly observer?: unknown }>>)[TELEMETRY_CARRIER_KEY];
    const obs = carrier?.observer as
      | { emitLog?: (level: string, message: string, attrs?: Record<string, string | number | boolean>) => void }
      | undefined;
    const handle = app?.capabilities?.get<{
      emitLog?: (level: string, message: string, attrs?: Record<string, string | number | boolean>) => void;
    }>(OBSERVE_HANDLE_KEY);
    const sink = typeof obs?.emitLog === 'function' ? obs : typeof handle?.emitLog === 'function' ? handle : undefined;
    if (!sink?.emitLog) return;

    const cleanAttrs: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(attrs)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        cleanAttrs[k] = v;
      }
    }
    if (err !== undefined) {
      cleanAttrs['error.message'] = describeThrown(err);
    }
    sink.emitLog(LOG_TO_OTEL_SEVERITY[level], message, cleanAttrs);
  } catch {
    return;
  }
}

export interface LoggerContext extends Context {
  log: ILogger;
}

export interface LoggerMiddlewareOptions extends LoggerOptions {
  app?: {
    readonly capabilities?: {
      // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
      get<T>(key: symbol | string): T | undefined;
    };
  };
  skip?: (ctx: Context) => boolean;
  formatMessage?: (ctx: Context, duration: number) => string;
  successLevel?: LogLevel;
  clientErrorLevel?: LogLevel;
  serverErrorLevel?: LogLevel;
  logRequestStart?: boolean;
  environment?: 'development' | 'production';
  correlationIdHeader?: string;
  stateKey?: string;
  generateCorrelationId?: boolean;
  context?: string;
}

const DANGEROUS_STATE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function validateStateKey(key: string): void {
  if (DANGEROUS_STATE_KEYS.has(key)) {
    throw new NextRushError(
      `[@nextrush/logger] Unsafe stateKey: "${key}". This key could cause prototype pollution.`,
      {
        code: 'LOGGER_UNSAFE_STATE_KEY',
        status: 500,
        fix: 'Choose a plain stateKey name such as "requestId" or "correlationId".',
      },
    );
  }
}

function generateCorrelationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    let hex = '';
    for (const byte of bytes) {
      hex += byte.toString(16).padStart(2, '0');
    }
    return hex;
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 10)}`;
}

function getCorrelationId(ctx: Context, lowerHeader: string): string | undefined {
  if (typeof ctx.get === 'function') {
    const val = ctx.get(lowerHeader);
    if (typeof val === 'string' && isSafeCorrelationId(val)) return val;
    if (typeof val === 'string' && val.length > 0) return undefined;
  }
  const headers = ctx.headers as unknown;
  if (typeof headers !== 'object' || headers === null) return undefined;

  const value = (headers as Record<string, string | string[] | undefined>)[lowerHeader];
  if (typeof value === 'string' && isSafeCorrelationId(value)) return value;
  if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'string' && isSafeCorrelationId(value[0])) {
    return value[0];
  }
  return undefined;
}

function resolveCorrelationId(
  ctx: Context,
  lowerHeader: string,
  stateKey: string,
  shouldGenerateId: boolean,
): string | undefined {
  const fromState = readActiveRequestId(ctx, stateKey);
  if (fromState !== undefined) return fromState;
  const fromHeader = getCorrelationId(ctx, lowerHeader);
  if (fromHeader !== undefined) return fromHeader;
  return shouldGenerateId ? generateCorrelationId() : undefined;
}

function attachLazyLogger(
  ctx: Context,
  baseLogger: ILogger,
  correlationId: string | undefined,
): () => ILogger {
  let materialized: ILogger | undefined;
  if (correlationId !== undefined) {
    Object.defineProperty(ctx, 'log', {
      configurable: true,
      enumerable: true,
      get(): ILogger {
        return (materialized ??= baseLogger.withCorrelationId(correlationId));
      },
      set(value: ILogger) {
        materialized = value;
      },
    });
    return () => (materialized ??= baseLogger.withCorrelationId(correlationId));
  }
  (ctx as LoggerContext).log = baseLogger;
  return () => materialized ?? baseLogger;
}

function hasQueryParams(ctx: Context): boolean {
  const url = ctx.url;
  if (typeof url === 'string' && !url.includes('?') && !Object.hasOwn(ctx, 'query')) {
    return false;
  }
  return Object.keys(ctx.query).length > 0;
}

export function logger(options: LoggerMiddlewareOptions = {}): Middleware {
  const {
    app,
    skip,
    formatMessage,
    successLevel = 'info',
    clientErrorLevel = 'warn',
    serverErrorLevel = 'error',
    environment = 'development',
    logRequestStart = environment !== 'production',
    correlationIdHeader = 'x-request-id',
    stateKey = 'requestId',
    generateCorrelationId: shouldGenerateId = true,
    context: loggerContext = 'nextrush',
    ...loggerOptions
  } = options;

  validateStateKey(stateKey);
  const lowerHeader = correlationIdHeader.toLowerCase();
  const baseLogger = createLogger(loggerContext, loggerOptions);

  const mw: Middleware = (ctx: Context, next: () => Promise<void>): Promise<void> => {
    if (skip !== undefined) {
      try {
        if (skip(ctx)) return next();
      } catch (err) {
        return Promise.reject(toError(err));
      }
    }

    const start = Date.now();
    const correlationId = resolveCorrelationId(ctx, lowerHeader, stateKey, shouldGenerateId);

    const resolveLogger = attachLazyLogger(ctx, baseLogger, correlationId);
    if (correlationId !== undefined) {
      ctx.set(correlationIdHeader, correlationId);
    }

    const traceCorrelation = readTraceCorrelation(ctx, app);

    if (logRequestStart && baseLogger.isLevelEnabled('debug')) {
      resolveLogger().debug('Request started', {
        method: ctx.method,
        path: ctx.path,
        query: hasQueryParams(ctx) ? redactQuery(ctx.query) : undefined,
        ip: ctx.ip,
        ...traceCorrelation,
      });
    }

    const emitCompletion = (err: unknown): void => {
      const status =
        err !== undefined
          ? (readErrorStatus(err) ?? (typeof ctx.status === 'number' && ctx.status >= 400 ? ctx.status : 500))
          : ctx.status || 200;
      const level =
        status >= 500 ? serverErrorLevel : status >= 400 ? clientErrorLevel : successLevel;

      if (err === undefined && !baseLogger.isLevelEnabled(level)) {
        return;
      }

      const duration = Date.now() - start;
      const message = formatMessage !== undefined ? formatMessage(ctx, duration) : `${ctx.method} ${ctx.path}`;
      const activeTrace = readTraceCorrelation(ctx, app) ?? traceCorrelation;
      const logData: Record<string, unknown> = {
        method: ctx.method,
        path: ctx.path,
        status,
        duration,
        ...activeTrace,
      };
      if (hasQueryParams(ctx)) {
        logData.query = redactQuery(ctx.query);
      }

      const activeLogger = resolveLogger();
      if (err !== undefined) {
        const errorObj = toError(err);
        activeLogger.error(message, errorObj, logData);
        forwardToTelemetryLogSink(ctx, 'error', message, logData, err, app);
        return;
      }

      forwardToTelemetryLogSink(ctx, level, message, logData, undefined, app);

      switch (level) {
        case 'trace':
          activeLogger.trace(message, logData);
          break;
        case 'debug':
          activeLogger.debug(message, logData);
          break;
        case 'info':
          activeLogger.info(message, logData);
          break;
        case 'warn':
          activeLogger.warn(message, logData);
          break;
        case 'error':
          activeLogger.error(message, logData);
          break;
        case 'fatal':
          activeLogger.fatal(message, logData);
          break;
      }
    };

    try {
      const res = next();
      if (typeof (res as { then?: unknown } | undefined)?.then === 'function') {
        return res.then(
          () => {
            emitCompletion(undefined);
          },
          (err: unknown) => {
            emitCompletion(err);
            throw err;
          },
        );
      }
      emitCompletion(undefined);
      return RESOLVED_PROMISE;
    } catch (err) {
      emitCompletion(err);
      return Promise.reject(toError(err));
    }
  };
  return stampMiddlewareMeta(mw, { name: 'requestLogger', category: 'observability' }, { configurable: true });
}

export function attachLogger(options: LoggerMiddlewareOptions = {}): Middleware {
  const {
    correlationIdHeader = 'x-request-id',
    stateKey = 'requestId',
    generateCorrelationId: shouldGenerateId = true,
    context: loggerContext = 'nextrush',
    ...loggerOptions
  } = options;

  validateStateKey(stateKey);
  const lowerHeader = correlationIdHeader.toLowerCase();
  const baseLogger = createLogger(loggerContext, loggerOptions);

  const mw: Middleware = (ctx: Context, next: () => Promise<void>): Promise<void> => {
    const correlationId = resolveCorrelationId(ctx, lowerHeader, stateKey, shouldGenerateId);

    attachLazyLogger(ctx, baseLogger, correlationId);
    if (correlationId !== undefined) {
      ctx.set(correlationIdHeader, correlationId);
    }

    return next();
  };
  return stampMiddlewareMeta(mw, { name: 'attachLogger', category: 'observability' }, { configurable: true });
}

export function hasLogger(ctx: Context): ctx is LoggerContext {
  const logInstance = (ctx as Partial<LoggerContext>).log;
  return typeof logInstance?.info === 'function';
}

export function getLogger(ctx: Context, fallbackContext = 'nextrush'): ILogger {
  if (hasLogger(ctx)) {
    return ctx.log;
  }
  return createLogger(fallbackContext);
}
