import { TelemetryConfigError } from '@nextrush/telemetry';

export interface ParsedOtelEnv {
  readonly serviceName?: string;
  readonly endpoint?: string;
  readonly tracesUrl?: string;
  readonly metricsUrl?: string;
  readonly logsUrl?: string;
  readonly headers?: Record<string, string>;
  readonly protocol?: 'http/protobuf' | 'http/json';
  readonly compression?: 'gzip' | 'none';
  readonly timeoutMs?: number;
  readonly propagators?: readonly string[];
  readonly bspScheduleDelayMs?: number;
  readonly bspMaxExportBatchSize?: number;
  readonly bspMaxQueueSize?: number;
  readonly metricExportIntervalMs?: number;
  readonly semconvStabilityOptIn?: string;
  readonly resourceAttributes?: Record<string, string>;
  readonly sampleRatio?: number;
  readonly disabled?: boolean;
  readonly denoNativeOtel?: boolean;
}

export function readEnv(key: string): string | undefined {
  const g = globalThis as unknown as {
    process?: { env?: Record<string, string | undefined> };
    Deno?: { env?: { get?: (k: string) => string | undefined } };
  };
  if (g.process?.env !== undefined) {
    return g.process.env[key];
  }
  try {
    return g.Deno?.env?.get?.(key);
  } catch {
    return undefined;
  }
}

function parseKeyValuePairs(
  raw: string | undefined,
  decodeValues: boolean,
  strictDecode = false,
): Record<string, string> | undefined {
  if (!raw || raw.trim().length === 0) return undefined;
  const out = Object.create(null) as Record<string, string>;
  let count = 0;
  for (const part of raw.split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const rawVal = part.slice(eq + 1).trim();
    if (!k) continue;
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    let v = rawVal;
    if (decodeValues) {
      try {
        v = decodeURIComponent(rawVal);
      } catch (err: unknown) {
        if (strictDecode) {
          throw new TelemetryConfigError(
            'TELEMETRY_INVALID_CONFIG',
            `Invalid percent-encoding in OTLP header/attribute value for key "${k}".`,
            'Ensure values in OTEL_EXPORTER_OTLP_HEADERS / OTEL_RESOURCE_ATTRIBUTES are valid URI-encoded strings.',
            { cause: err },
          );
        }
        v = rawVal;
      }
    }
    Object.defineProperty(out, k, {
      value: v,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    count += 1;
  }
  return count > 0 ? out : undefined;
}

function nonEmpty(val: string | undefined): string | undefined {
  return val !== undefined && val.length > 0 ? val : undefined;
}

function parsePositiveIntEnv(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function parseOtelEnv(envReader: (key: string) => string | undefined = readEnv): ParsedOtelEnv {
  const serviceName = nonEmpty(envReader('OTEL_SERVICE_NAME'));
  const endpoint = nonEmpty(envReader('OTEL_EXPORTER_OTLP_ENDPOINT'));
  const tracesUrl = nonEmpty(envReader('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'));
  const metricsUrl = nonEmpty(envReader('OTEL_EXPORTER_OTLP_METRICS_ENDPOINT'));
  const logsUrl = nonEmpty(envReader('OTEL_EXPORTER_OTLP_LOGS_ENDPOINT'));
  const headers = parseKeyValuePairs(envReader('OTEL_EXPORTER_OTLP_HEADERS'), true, true);
  const resourceAttributes = parseKeyValuePairs(envReader('OTEL_RESOURCE_ATTRIBUTES'), true, true);
  const rawProto = envReader('OTEL_EXPORTER_OTLP_PROTOCOL')?.trim().toLowerCase();
  const protocol: 'http/protobuf' | 'http/json' | undefined =
    rawProto === 'http/json' ? 'http/json' : rawProto === 'http/protobuf' ? 'http/protobuf' : undefined;
  const rawComp = envReader('OTEL_EXPORTER_OTLP_COMPRESSION')?.trim().toLowerCase();
  const compression: 'gzip' | 'none' | undefined =
    rawComp === 'gzip' ? 'gzip' : rawComp === 'none' ? 'none' : undefined;
  const timeoutMs = parsePositiveIntEnv(envReader('OTEL_EXPORTER_OTLP_TIMEOUT'));
  const rawProps = nonEmpty(envReader('OTEL_PROPAGATORS'));
  const propagators =
    rawProps !== undefined
      ? rawProps
          .split(',')
          .map((p) => p.trim().toLowerCase())
          .filter((p) => p.length > 0)
      : undefined;
  const bspScheduleDelayMs = parsePositiveIntEnv(envReader('OTEL_BSP_SCHEDULE_DELAY'));
  const bspMaxExportBatchSize = parsePositiveIntEnv(envReader('OTEL_BSP_MAX_EXPORT_BATCH_SIZE'));
  const bspMaxQueueSize = parsePositiveIntEnv(envReader('OTEL_BSP_MAX_QUEUE_SIZE'));
  const metricExportIntervalMs = parsePositiveIntEnv(envReader('OTEL_METRIC_EXPORT_INTERVAL'));
  const semconvStabilityOptIn = nonEmpty(envReader('OTEL_SEMCONV_STABILITY_OPT_IN'));

  const samplerName = envReader('OTEL_TRACES_SAMPLER')?.trim().toLowerCase();
  const samplerArg = envReader('OTEL_TRACES_SAMPLER_ARG')?.trim();
  let sampleRatio: number | undefined;
  if (samplerName === 'always_on' || samplerName === 'parentbased_always_on') {
    sampleRatio = 1;
  } else if (samplerName === 'always_off' || samplerName === 'parentbased_always_off') {
    sampleRatio = 0;
  } else if (
    (samplerName === 'traceidratio' || samplerName === 'parentbased_traceidratio') &&
    samplerArg !== undefined
  ) {
    const parsed = Number.parseFloat(samplerArg);
    if (Number.isFinite(parsed)) sampleRatio = parsed;
  }

  const disabled = envReader('OTEL_SDK_DISABLED')?.trim().toLowerCase() === 'true';
  const denoNativeOtel = envReader('OTEL_DENO')?.trim().toLowerCase() === 'true';

  return {
    ...(serviceName !== undefined ? { serviceName } : {}),
    ...(endpoint !== undefined ? { endpoint } : {}),
    ...(tracesUrl !== undefined ? { tracesUrl } : {}),
    ...(metricsUrl !== undefined ? { metricsUrl } : {}),
    ...(logsUrl !== undefined ? { logsUrl } : {}),
    ...(headers !== undefined ? { headers } : {}),
    ...(protocol !== undefined ? { protocol } : {}),
    ...(compression !== undefined ? { compression } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(propagators !== undefined && propagators.length > 0 ? { propagators } : {}),
    ...(bspScheduleDelayMs !== undefined ? { bspScheduleDelayMs } : {}),
    ...(bspMaxExportBatchSize !== undefined ? { bspMaxExportBatchSize } : {}),
    ...(bspMaxQueueSize !== undefined ? { bspMaxQueueSize } : {}),
    ...(metricExportIntervalMs !== undefined ? { metricExportIntervalMs } : {}),
    ...(semconvStabilityOptIn !== undefined ? { semconvStabilityOptIn } : {}),
    ...(resourceAttributes !== undefined ? { resourceAttributes } : {}),
    ...(sampleRatio !== undefined ? { sampleRatio } : {}),
    ...(disabled ? { disabled } : {}),
    ...(denoNativeOtel ? { denoNativeOtel } : {}),
  };
}
