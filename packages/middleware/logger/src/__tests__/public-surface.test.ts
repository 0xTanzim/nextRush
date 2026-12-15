import { describe, expect, expectTypeOf, it } from 'vitest';
import * as logApi from '@nextrush/log';
import type { LoggerContext, LoggerMiddlewareOptions } from '../index';
import type {
  AsyncLogContext,
  BatchTransport,
  BatchTransportOptions,
  GlobalLoggerConfig,
  ILogger,
  LogContext,
  LogEntry,
  Logger,
  LoggerOptions,
  LogLevel,
  LogTransport,
  NamespaceRateLimits,
  PerformanceMetrics,
  RateLimitOptions,
  RateLimitStats,
  RuntimeEnvironment,
  RuntimeInfo,
  SerializedError,
  Timer,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('locks re-exports against the installed @nextrush/log surface (link guard)', () => {
    const reexportedFromLog = [
      'addGlobalTransport',
      'configure',
      'createBatchTransport',
      'createContextMiddleware',
      'createFilteredTransport',
      'createLogger',
      'createRateLimitedTransport',
      'disableLogging',
      'getAsyncContext',
      'log',
      'runWithContext',
    ];
    for (const symbol of reexportedFromLog) {
      expect(symbol in logApi, `@nextrush/log no longer exports "${symbol}"`).toBe(true);
    }
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      LoggerContext,
      LoggerMiddlewareOptions,
      AsyncLogContext,
      BatchTransport,
      BatchTransportOptions,
      GlobalLoggerConfig,
      ILogger,
      LogContext,
      LogEntry,
      LoggerOptions,
      LogLevel,
      LogTransport,
      NamespaceRateLimits,
      PerformanceMetrics,
      RateLimitOptions,
      RateLimitStats,
      RuntimeEnvironment,
      RuntimeInfo,
      SerializedError,
      Timer,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
