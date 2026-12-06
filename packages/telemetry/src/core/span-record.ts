import { getTraceContext } from './endpoints';
import type { Redactor } from './redactor';
import { TELEMETRY_CONTEXT_KEY, type ActiveSpan, type SpanExportRecord, type SpanOptions, type TelemetrySink } from './types';
import { generateSpanId, generateTraceId } from './w3c-codec';

const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');

export interface ActiveSpanContextRef {
  readonly traceId: string;
  readonly spanId: string;
  readonly sampled: boolean;
  readonly activeSpanIds?: string[];
}

export type CpuTimeReader = () => number | undefined;

export interface SpanRecordBuildInput {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly name: string;
  readonly kind: 'SERVER' | 'CLIENT' | 'INTERNAL';
  readonly startTimeMs: number;
  readonly durationMs: number;
  readonly statusCode: number;
  readonly error?: boolean;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
  readonly redactor?: Redactor;
}

export function buildSpanRecord(input: SpanRecordBuildInput): SpanExportRecord {
  const attrs = input.redactor ? input.redactor.redactAttributes(input.attributes) : input.attributes;
  return {
    traceId: input.traceId,
    spanId: input.spanId,
    ...(input.parentSpanId ? { parentSpanId: input.parentSpanId } : {}),
    name: input.name,
    kind: input.kind,
    startTimeMs: input.startTimeMs,
    durationMs: input.durationMs,
    statusCode: input.statusCode,
    ...(input.error !== undefined ? { error: input.error } : {}),
    ...(attrs !== undefined ? { attributes: attrs } : {}),
  };
}

export interface WithSpanRuntime {
  readonly sinks: readonly TelemetrySink[];
  readonly redactor?: Redactor;
  readonly nowMs: () => number;
  readonly captureSampledCpuTime?: boolean;
  readonly readCpuTimeUs?: CpuTimeReader;
  readonly onSpan?: (span: SpanExportRecord) => void;
  readonly onDrop?: () => void;
  readonly getActiveContext?: () => ActiveSpanContextRef | undefined;
  readonly runWithActiveSpan?: <R>(ref: ActiveSpanContextRef, fn: () => R) => R;
}

export async function executeWithSpan<T>(
  name: string,
  fn: (span: ActiveSpan) => T | Promise<T>,
  spanOptions: SpanOptions | undefined,
  runtime: WithSpanRuntime,
): Promise<T> {
  const ctx = spanOptions?.ctx;
  const ctxParent = getTraceContext(ctx);
  const ambientParent = ctxParent === undefined ? runtime.getActiveContext?.() : undefined;
  const traceId = ctxParent?.traceId ?? ambientParent?.traceId ?? generateTraceId();
  const spanId = generateSpanId();
  const sampled = ctxParent?.sampled ?? ambientParent?.sampled ?? true;

  let activeStack: string[] | undefined;
  if (ctx !== undefined) {
    const rec = ctx as unknown as Partial<Record<symbol, { readonly token?: { activeSpanIds?: string[] } }>>;
    const carrier = rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY];
    activeStack = carrier?.token?.activeSpanIds;
  } else if (ambientParent?.activeSpanIds !== undefined) {
    activeStack = ambientParent.activeSpanIds;
  }
  const parentSpanId =
    activeStack !== undefined && activeStack.length > 0
      ? activeStack[activeStack.length - 1]
      : (ctxParent?.spanId ?? ambientParent?.spanId);

  const startMono = runtime.nowMs();
  const startWall = Date.now();
  const cpuStartUs = sampled && runtime.captureSampledCpuTime ? runtime.readCpuTimeUs?.() : undefined;

  const attrs: Record<string, string | number | boolean> = { ...(spanOptions?.attributes ?? {}) };
  let hasError = false;
  let ended = false;

  const span: ActiveSpan = {
    traceId,
    spanId,
    setAttribute(key, value) {
      attrs[key] = value;
    },
    recordException(err) {
      hasError = true;
      attrs['exception.message'] = err instanceof Error ? err.message : String(err);
    },
    end() {
      if (ended) return;
      ended = true;
      const durationMs = Math.max(0, runtime.nowMs() - startMono);
      if (cpuStartUs !== undefined) {
        const cpuEndUs = runtime.readCpuTimeUs?.();
        if (cpuEndUs !== undefined && cpuEndUs >= cpuStartUs) {
          attrs['thread.cpu_time_us'] = Math.round(cpuEndUs - cpuStartUs);
        }
      }

      if (sampled && (runtime.sinks.length > 0 || runtime.onSpan !== undefined)) {
        const record = buildSpanRecord({
          traceId,
          spanId,
          parentSpanId,
          name,
          kind: spanOptions?.kind ?? 'INTERNAL',
          startTimeMs: startWall,
          durationMs,
          statusCode: hasError ? 500 : 200,
          error: hasError,
          attributes: attrs,
          redactor: runtime.redactor,
        });
        runtime.onSpan?.(record);
        for (const sink of runtime.sinks) {
          try {
            sink.onSpan?.(record);
          } catch {
            runtime.onDrop?.();
          }
        }
      }
    },
  };

  if (activeStack !== undefined) {
    activeStack.push(spanId);
  }
  const runBody = (): T | Promise<T> => fn(span);
  try {
    if (runtime.runWithActiveSpan !== undefined && sampled) {
      return await runtime.runWithActiveSpan(
        { traceId, spanId, sampled, ...(activeStack !== undefined ? { activeSpanIds: activeStack } : {}) },
        runBody,
      );
    }
    return await runBody();
  } catch (err) {
    span.recordException(err);
    throw err;
  } finally {
    if (activeStack !== undefined) {
      const idx = activeStack.lastIndexOf(spanId);
      if (idx !== -1) activeStack.splice(idx, 1);
    }
    span.end();
  }
}
