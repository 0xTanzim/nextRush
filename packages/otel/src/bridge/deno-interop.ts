import type { RuntimeCapabilities } from '@nextrush/types';
import type { AttributePrimitive } from '../ir/types';
import type { OtelApiLike } from './otel-api';

export type DenoOtelMode = 'enrich' | 'duplicate' | 'off';

export interface DenoEnvLike {
  get(key: string): string | undefined;
}

export interface DenoOtelDetectionOptions {
  readonly env?: DenoEnvLike | Readonly<Record<string, string | undefined>>;
  readonly nativeOtelEnvCapable?: boolean;
  readonly capabilities?: Pick<RuntimeCapabilities, 'nativeOtelEnv'>;
}

export interface DenoEnrichResult {
  readonly enriched: boolean;
  readonly suppressDuplicateRootSpan: boolean;
}

function readEnvSafe(
  key: string,
  override?: DenoEnvLike | Readonly<Record<string, string | undefined>>,
): string | undefined {
  if (override !== undefined) {
    if (typeof (override as DenoEnvLike).get === 'function') {
      try {
        return (override as DenoEnvLike).get(key);
      } catch {
        return undefined;
      }
    }
    return (override as Readonly<Record<string, string | undefined>>)[key];
  }

  const g = globalThis as {
    readonly Deno?: { readonly env?: DenoEnvLike };
    readonly process?: { readonly env?: Readonly<Record<string, string | undefined>> };
  };

  if (g.Deno?.env !== undefined && typeof g.Deno.env.get === 'function') {
    try {
      return g.Deno.env.get(key);
    } catch {
      return undefined;
    }
  }

  return g.process?.env?.[key];
}

export function isDenoNativeOtelEnabled(options: DenoOtelDetectionOptions = {}): boolean {
  const capable = options.nativeOtelEnvCapable ?? options.capabilities?.nativeOtelEnv;
  if (capable === false) {
    return false;
  }
  const value = readEnvSafe('OTEL_DENO', options.env);
  return value === 'true' || value === '1';
}

export function resolveDenoOtelMode(
  requestedMode: DenoOtelMode = 'enrich',
  options: DenoOtelDetectionOptions = {},
): DenoOtelMode {
  if (requestedMode === 'off') return 'off';
  if (!isDenoNativeOtelEnabled(options)) return 'off';
  return requestedMode;
}

export function enrichAmbientDenoSpan(
  attributes: Readonly<Record<string, AttributePrimitive>>,
  api: OtelApiLike | null | undefined,
  mode: DenoOtelMode = 'enrich',
  options: DenoOtelDetectionOptions = {},
): DenoEnrichResult {
  const effectiveMode = resolveDenoOtelMode(mode, options);
  if (effectiveMode === 'off' || api === null || api === undefined) {
    return { enriched: false, suppressDuplicateRootSpan: false };
  }

  const activeSpan = api.trace.getActiveSpan?.(api.context.active());
  if (activeSpan === undefined) {
    return { enriched: false, suppressDuplicateRootSpan: false };
  }

  if (typeof activeSpan.setAttributes === 'function') {
    activeSpan.setAttributes(attributes);
  } else if (typeof activeSpan.setAttribute === 'function') {
    for (const [k, v] of Object.entries(attributes)) {
      activeSpan.setAttribute(k, v);
    }
  }

  return {
    enriched: true,
    suppressDuplicateRootSpan: effectiveMode === 'enrich',
  };
}
