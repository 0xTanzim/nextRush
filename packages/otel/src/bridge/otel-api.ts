import type { TraceContext } from '@nextrush/telemetry';
import type { AttributePrimitive } from '../ir/types';

export interface OtelSpanContextLike {
  readonly traceId: string;
  readonly spanId: string;
  readonly traceFlags: number;
  readonly isRemote?: boolean;
}

export interface OtelSpanLike {
  setAttribute?(key: string, value: AttributePrimitive): unknown;
  setAttributes?(attributes: Readonly<Record<string, AttributePrimitive>>): unknown;
  spanContext?(): OtelSpanContextLike;
}

export type OtelContextLike = Record<symbol, unknown>;

export interface OtelApiLike {
  readonly context: {
    active(): OtelContextLike;
    with<T>(ctx: OtelContextLike, fn: () => T): T;
  };
  readonly trace: {
    getActiveSpan?(ctx?: OtelContextLike): OtelSpanLike | undefined;
    setSpanContext?(ctx: OtelContextLike, spanContext: OtelSpanContextLike): OtelContextLike;
  };
}

let cachedOtelApi: OtelApiLike | null | undefined;

export async function loadOtelApi(): Promise<OtelApiLike | null> {
  if (cachedOtelApi !== undefined) {
    return cachedOtelApi;
  }
  try {
    const modName = '@opentelemetry/api';
    const loaded = (await import(modName)) as Partial<OtelApiLike>;
    if (
      typeof loaded === 'object' &&
      loaded.context !== undefined &&
      loaded.trace !== undefined
    ) {
      cachedOtelApi = loaded as OtelApiLike;
      return cachedOtelApi;
    }
  } catch {
    // Optional peer dependency @opentelemetry/api is not installed.
  }
  cachedOtelApi = null;
  return null;
}

export function resetOtelApiCacheForTests(): void {
  cachedOtelApi = undefined;
}

export function withOtelApiContext<T>(
  api: OtelApiLike | null | undefined,
  traceCtx: TraceContext | undefined,
  fn: () => T,
): T {
  if (
    api === null ||
    api === undefined ||
    traceCtx === undefined ||
    api.trace.setSpanContext === undefined
  ) {
    return fn();
  }
  const active = api.context.active();
  const nextCtx = api.trace.setSpanContext(active, {
    traceId: traceCtx.traceId,
    spanId: traceCtx.spanId,
    traceFlags: traceCtx.sampled ? 1 : 0,
    isRemote: false,
  });
  return api.context.with(nextCtx, fn);
}
