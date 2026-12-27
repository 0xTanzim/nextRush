import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import * as telemetryApi from '../index';

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = join(here, '..');

function collectCoreFiles(dir: string): string[] {
  const out: string[] = [join(dir, 'index.ts')];
  const coreDir = join(dir, 'core');
  for (const entry of readdirSync(coreDir)) {
    const full = join(coreDir, entry);
    if (statSync(full).isDirectory()) {
      for (const sub of readdirSync(full)) {
        if (sub.endsWith('.ts')) out.push(join(full, sub));
      }
    } else if (entry.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(telemetryApi).sort();

    const expectedRuntime = [
      'CardinalityGuard',
      'DEFAULT_BAGGAGE_MAX_BYTES',
      'DEFAULT_BAGGAGE_MAX_ENTRIES',
      'DEFAULT_DENIED_HEADERS',
      'DEFAULT_DEV_SAMPLING_RATIO',
      'DEFAULT_ERROR_SAMPLE_CAP_PER_SEC',
      'DEFAULT_HISTOGRAM_BOUNDS_MS',
      'DEFAULT_MAX_SERIES',
      'DEFAULT_PROD_SAMPLING_RATIO',
      'DEFAULT_SLOW_REQUEST_THRESHOLD_MS',
      'DEFAULT_TRACE_STREAM_MAX_CLIENTS',
      'DEFAULT_TRACE_STREAM_RING_SIZE',
      'DYNAMIC_OVERFLOW_ROUTE_ID',
      'HDR_MAX_VALUE_US',
      'HDR_MIN_VALUE_US',
      'HISTOGRAM_BUCKET_COUNT',
      'HISTOGRAM_SLOT_BYTES',
      'HISTOGRAM_SLOT_U32_STRIDE',
      'HdrHistogram',
      'HistogramBank',
      'MAX_ATTRIBUTE_LENGTH',
      'MIDDLEWARE_NAME_KEY',
      'OVERFLOW_SERIES_KEY',
      'REDACTED_ERROR_VALUE',
      'REDACTED_VALUE',
      'STREAM_OBSERVER_KEY',
      'CLASS_OBSERVED_KEY',
      'TELEMETRY_CARRIER_KEY',
      'TRACEPARENT_LENGTH',
      'TRACESTATE_MAX_BYTES',
      'TelemetryConfigError',
      'UNMATCHED_ROUTE_ID',
      'UNMATCHED_ROUTE_PATTERN',
      'assertEndpointAuth',
      'bucketIndexForMs',
      'buildSpanRecord',
      'computeErrorFingerprint',
      'createHdrHistogram',
      'applyTelemetryIRPass',
      'createMetricsHandler',
      'createRedactor',
      'createSampler',
      'createTelemetry',
      'decrementSampledTraceCount',
      'describeThrownRecord',
      'getActiveSpanRef',
      'getAmbientObserveHandle',
      'getTelemetryInternal',
      'incrementSampledTraceCount',
      'runInAmbientSpanContext',
      'createTraceStreamHub',
      'createTracedFetch',
      'defaultTimeGetter',
      'enforceEndpointOriginSecurity',
      'executeWithSpan',
      'extractTraceContextFromHeaders',
      'formatPrometheusText',
      'formatTimingMs',
      'formatTraceparent',
      'generateSpanId',
      'generateTraceId',
      'getLogCorrelation',
      'getTraceContext',
      'injectTraceHeaders',
      'isForbiddenProtoKey',
      'isProductionEnvironment',
      'isSampledTraceActive',
      'isSuspectHighCardinalityKey',
      'nameMiddleware',
      'parseBaggage',
      'parseTraceparent',
      'parseTracestate',
      'randomHexBytes',
      'responseTime',
      'sanitizeTimingDescription',
      'sanitizeTimingMetricName',
      'serializeBaggage',
      'serverTiming',
      'setTraceContext',
      'telemetry',
      'validateBaggagePolicy',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });

  it('enforces L1 pure-Web boundary: zero node:*, Bun, Deno, or process imports in src/index.ts and src/core/**', () => {
    const files = collectCoreFiles(srcRoot);
    const forbiddenImport = /\bfrom\s+['"](?:node:|bun:|deno:)/;
    const violations: string[] = [];

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      if (forbiddenImport.test(content)) {
        violations.push(file);
      }
    }

    expect(violations).toEqual([]);
  });
});

