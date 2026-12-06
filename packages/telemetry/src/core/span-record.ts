import { getTraceContext } from './endpoints';
import type { Redactor } from './redactor';
import type { ActiveSpan, SpanExportRecord, SpanOptions, TelemetrySink } from './types';
import { generateSpanId, generateTraceId } from './w3c-codec';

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
}

export async function executeWithSpan<T>(
  name: string,
  fn: (span: ActiveSpan) => T | Promise<T>,
  spanOptions: SpanOptions | undefined,
  runtime: WithSpanRuntime,
): Promise<T> {
  const parent = getTraceContext(spanOptions?.ctx);
  const traceId = parent?.traceId ?? generateTraceId();
  const spanId = generateSpanId();
  const startMono = runtime.nowMs();
  const startWall = Date.now();
  const sampled = parent?.sampled ?? true;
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
          parentSpanId: parent?.spanId,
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

  try {
    return await fn(span);
  } catch (err) {
    span.recordException(err);
    throw err;
  } finally {
    span.end();
  }
}
