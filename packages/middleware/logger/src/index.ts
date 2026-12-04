/**
 * @nextrush/logger - Request logging middleware for NextRush
 *
 * This package wraps @nextrush/log and provides:
 * - Re-exports of the @nextrush/log v0.3 public surface
 * - Request logging middleware for NextRush applications
 * - Automatic correlation ID handling
 * - Context-attached logger for request handlers
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { logger, createLogger } from '@nextrush/logger';
 *
 * const app = createApp();
 *
 * // Request logging middleware
 * app.use(logger());
 *
 * // Direct logging for application code
 * const log = createLogger('MyService');
 * log.info('Server starting');
 *
 * // Access logger in handlers via context
 * app.use(async (ctx) => {
 *   ctx.log.info('Processing request');
 *   ctx.json({ ok: true });
 * });
 * ```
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
import type { Context, Middleware } from '@nextrush/types';

/**
 * Extended context with logger attached
 *
 * Use this type when you need typed access to ctx.log
 *
 * @example
 * ```typescript
 * import type { LoggerContext } from '@nextrush/logger';
 *
 * app.get('/users', async (ctx) => {
 *   (ctx as LoggerContext).log.info('Processing request');
 * });
 *
 * // Or use the hasLogger type guard
 * if (hasLogger(ctx)) {
 *   ctx.log.info('Now typed correctly');
 * }
 * ```
 */
export interface LoggerContext extends Context {
  /** Request-scoped logger with correlation ID */
  log: ILogger;
}

export interface LoggerMiddlewareOptions extends LoggerOptions {
  /**
   * Skip logging for certain requests
   * @example
   * ```typescript
   * logger({ skip: (ctx) => ctx.path === '/health' })
   * ```
   */
  skip?: (ctx: Context) => boolean;

  /**
   * Custom message formatter
   * @default `${method} ${path}`
   */
  formatMessage?: (ctx: Context, duration: number) => string;

  /**
   * Log level for successful requests (2xx, 3xx)
   * @default 'info'
   */
  successLevel?: LogLevel;

  /**
   * Log level for client errors (4xx)
   * @default 'warn'
   */
  clientErrorLevel?: LogLevel;

  /**
   * Log level for server errors (5xx)
   * @default 'error'
   */
  serverErrorLevel?: LogLevel;

  /**
   * Whether to log request start
   * @default true in development, false in production
   */
  logRequestStart?: boolean;

  /**
   * Runtime environment used to derive the `logRequestStart` default
   * (development → on, production → off). Explicit `logRequestStart` wins.
   * A Web-standard, edge-portable signal — never reads `process.env`.
   * @default 'development'
   */
  environment?: 'development' | 'production';

  /**
   * Header name for correlation ID
   * @default 'x-request-id'
   */
  correlationIdHeader?: string;

  /**
   * Generate correlation ID if not present in headers
   * @default true
   */
  generateCorrelationId?: boolean;

  /**
   * Logger context/name prefix
   * @default 'nextrush'
   */
  context?: string;
}

/**
 * Generate a unique correlation ID using crypto when available
 * Falls back to timestamp + random for environments without crypto
 */
function generateCorrelationId(): string {
  // Use crypto.randomUUID() when available (Node.js 19+, modern browsers, Deno, Bun)
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  // Fallback: timestamp + random (sufficient for most use cases)
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 10);
  return `${timestamp}-${random}`;
}

/**
 * Get correlation ID from request headers
 * Handles string and array header values safely
 */
function getCorrelationIdFromHeaders(
  ctx: Context,
  headerName: string,
): string | undefined {
  // Safety check for undefined/null headers. The type says non-null, but a
  // caller can (and a regression test does) pass null at runtime.
  const headers = ctx.headers as unknown;
  if (typeof headers !== 'object' || headers === null) {
    return undefined;
  }

  const value = (headers as Record<string, string | string[] | undefined>)[headerName.toLowerCase()];
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'string') {
    return value[0];
  }
  return undefined;
}

function getLogLevelForStatus(
  status: number,
  options: {
    successLevel: LogLevel;
    clientErrorLevel: LogLevel;
    serverErrorLevel: LogLevel;
  },
): LogLevel {
  if (status >= 500) {
    return options.serverErrorLevel;
  }
  if (status >= 400) {
    return options.clientErrorLevel;
  }
  return options.successLevel;
}

/**
 * Request logging middleware for NextRush
 *
 * Features:
 * - Automatic request/response logging
 * - Correlation ID extraction/generation
 * - Attaches logger to context as `ctx.log`
 * - Duration tracking
 * - Configurable log levels per status code
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { logger } from '@nextrush/logger';
 *
 * const app = createApp();
 *
 * // Basic usage
 * app.use(logger());
 *
 * // With options
 * app.use(logger({
 *   minLevel: 'info',
 *   skip: (ctx) => ctx.path === '/health',
 *   logRequestStart: true,
 * }));
 *
 * // Access logger in handlers
 * app.use(async (ctx) => {
 *   ctx.log.info('Processing', { userId: ctx.params.id });
 *   ctx.json({ ok: true });
 * });
 * ```
 */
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

  const baseLogger = createLogger(loggerContext, loggerOptions);

  return async (ctx: Context, next: () => Promise<void>): Promise<void> => {
    if (skip?.(ctx)) {
      return next();
    }

    const start = Date.now();

    let correlationId = getCorrelationIdFromHeaders(ctx, correlationIdHeader);
    if (!correlationId && shouldGenerateId) {
      correlationId = generateCorrelationId();
    }

    const requestLogger = correlationId
      ? baseLogger.withCorrelationId(correlationId)
      : baseLogger;

    (ctx as LoggerContext).log = requestLogger;

    if (correlationId) {
      ctx.set(correlationIdHeader, correlationId);
    }

    // Log request start (development only by default)
    if (logRequestStart) {
      requestLogger.debug('Request started', {
        method: ctx.method,
        path: ctx.path,
        query: Object.keys(ctx.query).length > 0 ? ctx.query : undefined,
        ip: ctx.ip,
      });
    }

    let error: Error | undefined;

    try {
      await next();
    } catch (err) {
      error = err instanceof Error ? err : new Error(String(err));
      throw err;
    } finally {
      const duration = Date.now() - start;
      const status = ctx.status || 200;

      const message = formatMessage?.(ctx, duration) ?? `${ctx.method} ${ctx.path}`;

      const level = getLogLevelForStatus(status, {
        successLevel,
        clientErrorLevel,
        serverErrorLevel,
      });

      const logData: Record<string, unknown> = {
        method: ctx.method,
        path: ctx.path,
        status,
        duration,
      };

      if (Object.keys(ctx.query).length > 0) {
        logData.query = ctx.query;
      }

      if (error) {
        requestLogger.error(message, error, logData);
      } else {
        switch (level) {
          case 'trace':
            requestLogger.trace(message, logData);
            break;
          case 'debug':
            requestLogger.debug(message, logData);
            break;
          case 'info':
            requestLogger.info(message, logData);
            break;
          case 'warn':
            requestLogger.warn(message, logData);
            break;
          case 'error':
            requestLogger.error(message, logData);
            break;
          case 'fatal':
            requestLogger.fatal(message, logData);
            break;
        }
      }
    }
  };
}

/**
 * Create a middleware that attaches a logger to context without request logging
 *
 * Use this when you want `ctx.log` available but don't need request logging
 *
 * @example
 * ```typescript
 * app.use(attachLogger({ context: 'api' }));
 *
 * app.use(async (ctx) => {
 *   ctx.log.info('Handler called');
 * });
 * ```
 */
export function attachLogger(options: LoggerMiddlewareOptions = {}): Middleware {
  const {
    correlationIdHeader = 'x-request-id',
    generateCorrelationId: shouldGenerateId = true,
    context: loggerContext = 'nextrush',
    ...loggerOptions
  } = options;

  const baseLogger = createLogger(loggerContext, loggerOptions);

  return async (ctx: Context, next: () => Promise<void>): Promise<void> => {
    let correlationId = getCorrelationIdFromHeaders(ctx, correlationIdHeader);
    if (!correlationId && shouldGenerateId) {
      correlationId = generateCorrelationId();
    }

    const requestLogger = correlationId
      ? baseLogger.withCorrelationId(correlationId)
      : baseLogger;

    (ctx as LoggerContext).log = requestLogger;

    if (correlationId) {
      ctx.set(correlationIdHeader, correlationId);
    }

    await next();
  };
}

export function hasLogger(ctx: Context): ctx is LoggerContext {
  const log = (ctx as Partial<LoggerContext>).log;
  return typeof log?.info === 'function';
}

/**
 * Get logger from context, or create a fallback
 */
export function getLogger(ctx: Context, fallbackContext = 'nextrush'): ILogger {
  if (hasLogger(ctx)) {
    return ctx.log;
  }
  return createLogger(fallbackContext);
}
