import { describe, expect, expectTypeOf, it } from 'vitest';
import * as loggerApi from '../index';
import { log, createLogger, configure } from '../index';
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
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(loggerApi).sort();

    const expectedRuntime = [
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

      'logger',
      'attachLogger',
      'hasLogger',
      'getLogger',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(typeof log).toBe('object');
    expect(typeof createLogger).toBe('function');
    expect(typeof configure).toBe('function');
  });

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
