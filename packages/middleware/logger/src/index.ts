/**
 * @nextrush/logger - Request logging middleware wrapping `@nextrush/log`.
 *
 * @packageDocumentation
 */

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

import { createLogger, type ILogger, type LoggerOptions, type LogLevel } from '@nextrush/log';
import { RESOLVED_PROMISE, type Context, type Middleware } from '@nextrush/types';

export interface LoggerContext extends Context {
  log: ILogger;
}

export interface LoggerMiddlewareOptions extends LoggerOptions {
  skip?: (ctx: Context) => boolean;
  formatMessage?: (ctx: Context, duration: number) => string;
  successLevel?: LogLevel;
  clientErrorLevel?: LogLevel;
  serverErrorLevel?: LogLevel;
  logRequestStart?: boolean;
  environment?: 'development' | 'production';
  correlationIdHeader?: string;
  generateCorrelationId?: boolean;
  context?: string;
}

function generateCorrelationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 10)}`;
}

function getCorrelationId(ctx: Context, lowerHeader: string): string | undefined {
  // Prefer ctx.get() so Web adapters avoid materializing the full ctx.headers Record.
  if (typeof ctx.get === 'function') {
    const val = ctx.get(lowerHeader);
    if (typeof val === 'string' && val.length > 0) return val;
  }
  const headers = ctx.headers as unknown;
  if (typeof headers !== 'object' || headers === null) return undefined;

  const value = (headers as Record<string, string | string[] | undefined>)[lowerHeader];
  if (typeof value === 'string' && value.length > 0) return value;
  if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'string') return value[0];
  return undefined;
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
  if (typeof url === 'string' && url.indexOf('?') === -1 && !Object.hasOwn(ctx, 'query')) {
    return false;
  }
  return Object.keys(ctx.query).length > 0;
}

export function logger(options: LoggerMiddlewareOptions = {}): Middleware {
  const {
    skip,
    formatMessage,
    successLevel = 'info',
    clientErrorLevel = 'warn',
    serverErrorLevel = 'error',
    environment = 'development',
    logRequestStart = environment !== 'production',
    correlationIdHeader = 'x-request-id',
    generateCorrelationId: shouldGenerateId = true,
    context: loggerContext = 'nextrush',
    ...loggerOptions
  } = options;

  const lowerHeader = correlationIdHeader.toLowerCase();
  const baseLogger = createLogger(loggerContext, loggerOptions);

  return (ctx: Context, next: () => Promise<void>): Promise<void> => {
    if (skip !== undefined) {
      try {
        if (skip(ctx)) return next();
      } catch (err) {
        return Promise.reject(err);
      }
    }

    const start = Date.now();
    let correlationId = getCorrelationId(ctx, lowerHeader);
    if (correlationId === undefined && shouldGenerateId) {
      correlationId = generateCorrelationId();
    }

    const resolveLogger = attachLazyLogger(ctx, baseLogger, correlationId);
    if (correlationId !== undefined) {
      ctx.set(correlationIdHeader, correlationId);
    }

    if (logRequestStart && baseLogger.isLevelEnabled('debug')) {
      resolveLogger().debug('Request started', {
        method: ctx.method,
        path: ctx.path,
        query: hasQueryParams(ctx) ? ctx.query : undefined,
        ip: ctx.ip,
      });
    }

    const emitCompletion = (err: unknown): void => {
      const status = ctx.status || 200;
      const level =
        status >= 500 ? serverErrorLevel : status >= 400 ? clientErrorLevel : successLevel;

      if (err === undefined && !baseLogger.isLevelEnabled(level)) {
        return;
      }

      const duration = Date.now() - start;
      const message = formatMessage !== undefined ? formatMessage(ctx, duration) : `${ctx.method} ${ctx.path}`;
      const logData: Record<string, unknown> = {
        method: ctx.method,
        path: ctx.path,
        status,
        duration,
      };
      if (hasQueryParams(ctx)) {
        logData.query = ctx.query;
      }

      const activeLogger = resolveLogger();
      if (err !== undefined) {
        const errorObj = err instanceof Error ? err : new Error(String(err));
        activeLogger.error(message, errorObj, logData);
        return;
      }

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
      if (res !== undefined && typeof (res as Promise<void>).then === 'function') {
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
      return Promise.reject(err);
    }
  };
}

export function attachLogger(options: LoggerMiddlewareOptions = {}): Middleware {
  const {
    correlationIdHeader = 'x-request-id',
    generateCorrelationId: shouldGenerateId = true,
    context: loggerContext = 'nextrush',
    ...loggerOptions
  } = options;

  const lowerHeader = correlationIdHeader.toLowerCase();
  const baseLogger = createLogger(loggerContext, loggerOptions);

  return (ctx: Context, next: () => Promise<void>): Promise<void> => {
    let correlationId = getCorrelationId(ctx, lowerHeader);
    if (correlationId === undefined && shouldGenerateId) {
      correlationId = generateCorrelationId();
    }

    attachLazyLogger(ctx, baseLogger, correlationId);
    if (correlationId !== undefined) {
      ctx.set(correlationIdHeader, correlationId);
    }

    return next();
  };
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
