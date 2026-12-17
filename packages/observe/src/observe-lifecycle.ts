import { TelemetryConfigError } from '@nextrush/telemetry';
import type { ObserveOptions, ParsedOtelEnv } from './observe-handle';

export function validateOtlpUrl(label: string, raw: string | undefined): void {
  if (raw === undefined) return;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch (err: unknown) {
    throw new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      `Invalid ${label} URL "${raw}".`,
      `Provide a valid http:// or https:// URL for ${label}.`,
      { cause: err },
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      `Unsupported ${label} protocol "${parsed.protocol}".`,
      `Use http:// or https:// for ${label}.`,
    );
  }
}

export function validateObserveConfig(opts: ObserveOptions, env: ParsedOtelEnv): void {
  if (opts.sample !== undefined && (!Number.isFinite(opts.sample) || opts.sample < 0 || opts.sample > 1)) {
    throw new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      `Invalid sample ratio "${String(opts.sample)}": must be a finite number in [0, 1].`,
      'Set { sample: 0.1 } (or a value between 0 and 1).',
    );
  }
  if (opts.slowMs !== undefined && (!Number.isFinite(opts.slowMs) || opts.slowMs < 0)) {
    throw new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      `Invalid slowMs "${String(opts.slowMs)}": must be a non-negative finite number.`,
      'Set { slowMs: 500 } (>= 0).',
    );
  }
  if (opts.metricsIntervalMs !== undefined && (!Number.isFinite(opts.metricsIntervalMs) || opts.metricsIntervalMs < 0)) {
    throw new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      `Invalid metricsIntervalMs "${String(opts.metricsIntervalMs)}": must be a non-negative finite number.`,
      'Set { metricsIntervalMs: 60000 } (>= 0).',
    );
  }
  if (opts.errorSampleCapPerSec !== undefined && (!Number.isFinite(opts.errorSampleCapPerSec) || opts.errorSampleCapPerSec < 0)) {
    throw new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      `Invalid errorSampleCapPerSec "${String(opts.errorSampleCapPerSec)}": must be a non-negative finite number.`,
      'Set { errorSampleCapPerSec: 100 } (>= 0).',
    );
  }
  validateOtlpUrl('exportTo', opts.exportTo ?? env.endpoint);
  validateOtlpUrl('tracesUrl', opts.tracesUrl ?? env.tracesUrl);
  validateOtlpUrl('metricsUrl', opts.metricsUrl ?? env.metricsUrl);
  validateOtlpUrl('logsUrl', opts.logsUrl ?? env.logsUrl);
}

export function isEphemeralIsolate(): boolean {
  const g = globalThis as unknown as {
    readonly EdgeRuntime?: unknown;
    readonly WebSocketPair?: unknown;
    readonly navigator?: { readonly userAgent?: string };
    readonly process?: { readonly env?: Record<string, string | undefined>; readonly versions?: { readonly node?: unknown; readonly bun?: unknown } };
    readonly Deno?: { readonly env?: { readonly get?: (key: string) => string | undefined } };
  };
  if (typeof g.navigator?.userAgent === 'string' && g.navigator.userAgent.includes('Cloudflare-Workers')) {
    return true;
  }
  if (g.EdgeRuntime !== undefined || g.WebSocketPair !== undefined) {
    return g.process?.versions?.bun === undefined;
  }
  try {
    if (g.Deno?.env?.get?.('DENO_DEPLOYMENT_ID')) return true;
  } catch (err) {
    void err;
  }
  if (g.process?.env?.AWS_LAMBDA_FUNCTION_NAME !== undefined || g.process?.env?.VERCEL_REGION !== undefined) {
    return true;
  }
  return false;
}
