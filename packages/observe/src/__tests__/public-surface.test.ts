import { describe, expect, expectTypeOf, it } from 'vitest';
import * as observeApi from '../index';
import type {
  ObserveHandle,
  ObserveOptions,
  ParsedOtelEnv,
  TelemetryInstance,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(observeApi).sort();

    const expectedRuntime = [
      'DEFAULT_IGNORE_ROUTES',
      'ObserveModule',
      'TelemetryConfigError',
      'Tracer',
      'captureError',
      'count',
      'createNoopTracer',
      'createTelemetry',
      'createTracedFetch',
      'defaultTimeGetter',
      'emitLog',
      'formatTimingMs',
      'injectTraceHeaders',
      'isSampledTraceActive',
      'logContext',
      'observe',
      'parseOtelEnv',
      'responseTime',
      'runBackground',
      'sanitizeTimingDescription',
      'sanitizeTimingMetricName',
      'serverTiming',
      'setContext',
      'timing',
      'trace',
      'tracedFetch',
      'wrap',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [ObserveHandle, ObserveOptions, ParsedOtelEnv, TelemetryInstance];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
