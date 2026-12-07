import { getTraceContext } from './endpoints';
import type { Redactor } from './redactor';
import {
  TELEMETRY_CONTEXT_KEY,
  type ActiveSpan,
  type SpanEventRecord,
  type SpanExportRecord,
  type SpanLinkRecord,
  type SpanOptions,
  type TelemetrySink,
} from './types';
import { generateSpanId, generateTraceId } from './w3c-codec';

const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');
const DEFAULT_MAX_EVENTS_PER_SPAN = 32;
const DEFAULT_MAX_ATTRIBUTES_PER_SPAN = 64;

export interface ActiveSpanContextRef {
  readonly traceId: string;
  readonly spanId: string;
  readonly sampled: boolean;
  readonly traceState?: string;
  readonly activeSpanIds?: string[];
  readonly observeHandle?: unknown;
}

export type CpuTimeReader = () => number | undefined;

export interface SpanRecordBuildInput {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly traceState?: string;
  readonly name: string;
  readonly kind: 'SERVER' | 'CLIENT' | 'INTERNAL';
  readonly startTimeMs: number;
  readonly durationMs: number;
  readonly statusCode: number;
  readonly error?: boolean;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
  readonly events?: readonly SpanEventRecord[];
  readonly links?: readonly SpanLinkRecord[];
  readonly droppedAttributesCount?: number;
  readonly droppedEventsCount?: number;
  readonly redactor?: Redactor;
}

export function buildSpanRecord(input: SpanRecordBuildInput): SpanExportRecord {
  const attrs = input.redactor ? input.redactor.redactAttributes(input.attributes) : input.attributes;
  return {
    traceId: input.traceId,
    spanId: input.spanId,
    ...(input.parentSpanId ? { parentSpanId: input.parentSpanId } : {}),
    ...(input.traceState ? { traceState: input.traceState } : {}),
    name: input.name,
    kind: input.kind,
    startTimeMs: input.startTimeMs,
    durationMs: input.durationMs,
    statusCode: input.statusCode,
    ...(input.error !== undefined ? { error: input.error } : {}),
    ...(attrs !== undefined ? { attributes: attrs } : {}),
    ...(input.events !== undefined && input.events.length > 0 ? { events: input.events } : {}),
    ...(input.links !== undefined && input.links.length > 0 ? { links: input.links } : {}),
    ...(input.droppedAttributesCount !== undefined && input.droppedAttributesCount > 0
      ? { droppedAttributesCount: input.droppedAttributesCount }
      : {}),
    ...(input.droppedEventsCount !== undefined && input.droppedEventsCount > 0
      ? { droppedEventsCount: input.droppedEventsCount }
      : {}),
  };
}

export interface WithSpanRuntime {
  readonly sinks: readonly TelemetrySink[];
  readonly redactor?: Redactor;
  readonly nowMs: () => number;
  readonly captureSampledCpuTime?: boolean;
  readonly readCpuTimeUs?: CpuTimeReader;
  readonly maxEventsPerSpan?: number;
  readonly maxAttributesPerSpan?: number;
  readonly onSpan?: (span: SpanExportRecord) => void;
  readonly onDrop?: () => void;
  readonly getActiveContext?: () => ActiveSpanContextRef | undefined;
  readonly runWithActiveSpan?: <R>(ref: ActiveSpanContextRef, fn: () => R) => R;
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as PromiseLike<T>).then === 'function'
  );
}

export function executeWithSpanSync<T>(
  name: string,
  fn: (span: ActiveSpan) => T,
  spanOptions: SpanOptions | undefined,
  runtime: WithSpanRuntime,
): T {
  const ctx = spanOptions?.ctx;
  const ctxParent = getTraceContext(ctx);
  const ambientParent = ctxParent === undefined ? runtime.getActiveContext?.() : undefined;
  const traceId = ctxParent?.traceId ?? ambientParent?.traceId ?? generateTraceId();
  const spanId = generateSpanId();
  const sampled = ctxParent?.sampled ?? ambientParent?.sampled ?? true;
  const traceState = ctxParent?.traceState ?? ambientParent?.traceState;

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

  const maxAttrs = runtime.maxAttributesPerSpan ?? DEFAULT_MAX_ATTRIBUTES_PER_SPAN;
  const maxEvents = runtime.maxEventsPerSpan ?? DEFAULT_MAX_EVENTS_PER_SPAN;
  const attrs: Record<string, string | number | boolean> = {};
  let attrCount = 0;
  let droppedAttributesCount = 0;
  const events: SpanEventRecord[] = [];
  let droppedEventsCount = 0;
  let statusCode: number | undefined;
  let hasError = false;
  let ended = false;

  const setBoundedAttr = (key: string, value: string | number | boolean): void => {
    if (key in attrs) {
      attrs[key] = value;
      return;
    }
    if (attrCount >= maxAttrs) {
      droppedAttributesCount += 1;
      return;
    }
    attrs[key] = value;
    attrCount += 1;
  };

  if (spanOptions?.attributes !== undefined) {
    for (const [k, v] of Object.entries(spanOptions.attributes)) {
      setBoundedAttr(k, v);
    }
  }

  const pushEvent = (
    eventName: string,
    eventAttrs?: Readonly<Record<string, string | number | boolean>>,
  ): void => {
    if (events.length >= maxEvents) {
      droppedEventsCount += 1;
      return;
    }
    const safeAttrs =
      eventAttrs && runtime.redactor ? runtime.redactor.redactAttributes(eventAttrs) : eventAttrs;
    events.push({
      name: eventName,
      timeMs: Date.now(),
      ...(safeAttrs !== undefined ? { attributes: safeAttrs } : {}),
    });
  };

  const span: ActiveSpan = {
    traceId,
    spanId,
    setAttribute(key, value) {
      setBoundedAttr(key, value);
    },
    addEvent(eventName, eventAttrs) {
      pushEvent(eventName, eventAttrs);
    },
    setStatus(code, err) {
      statusCode = code;
      if (err !== undefined) {
        hasError = err;
      }
    },
    recordException(err) {
      hasError = true;
      const errType = err instanceof Error ? err.name : typeof err;
      const errMsg = err instanceof Error ? err.message : String(err);
      const errStack = err instanceof Error ? err.stack : undefined;
      setBoundedAttr('error.type', errType);
      setBoundedAttr('exception.message', errMsg);
      pushEvent('exception', {
        'exception.type': errType,
        'exception.message': errMsg,
        ...(errStack !== undefined ? { 'exception.stacktrace': errStack } : {}),
      });
    },
    end() {
      if (ended) return;
      ended = true;
      const durationMs = Math.max(0, runtime.nowMs() - startMono);
      if (cpuStartUs !== undefined) {
        const cpuEndUs = runtime.readCpuTimeUs?.();
        if (cpuEndUs !== undefined && cpuEndUs >= cpuStartUs) {
          setBoundedAttr('thread.cpu_time_us', Math.round(cpuEndUs - cpuStartUs));
        }
      }

      if (sampled && (runtime.sinks.length > 0 || runtime.onSpan !== undefined)) {
        const record = buildSpanRecord({
          traceId,
          spanId,
          parentSpanId,
          traceState,
          name,
          kind: spanOptions?.kind ?? 'INTERNAL',
          startTimeMs: startWall,
          durationMs,
          statusCode: statusCode ?? (hasError ? 500 : 200),
          error: hasError,
          attributes: attrs,
          events,
          links: spanOptions?.links,
          droppedAttributesCount,
          droppedEventsCount,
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

  const cleanupStackAndEnd = (): void => {
    if (activeStack !== undefined) {
      const idx = activeStack.lastIndexOf(spanId);
      if (idx !== -1) activeStack.splice(idx, 1);
    }
    span.end();
  };

  if (activeStack !== undefined) {
    activeStack.push(spanId);
  }
  const runBody = (): T => fn(span);
  try {
    const result =
      runtime.runWithActiveSpan !== undefined && sampled
        ? runtime.runWithActiveSpan(
            {
              traceId,
              spanId,
              sampled,
              ...(traceState !== undefined ? { traceState } : {}),
              ...(activeStack !== undefined ? { activeSpanIds: activeStack } : {}),
              ...(ambientParent?.observeHandle !== undefined
                ? { observeHandle: ambientParent.observeHandle }
                : {}),
            },
            runBody,
          )
        : runBody();

    if (isPromiseLike<unknown>(result)) {
      return Promise.resolve(result).then(
        (val) => {
          cleanupStackAndEnd();
          return val;
        },
        (err: unknown) => {
          span.recordException(err);
          cleanupStackAndEnd();
          throw err;
        },
      ) as unknown as T;
    }

    cleanupStackAndEnd();
    return result;
  } catch (err: unknown) {
    span.recordException(err);
    cleanupStackAndEnd();
    throw err;
  }
}

export async function executeWithSpan<T>(
  name: string,
  fn: (span: ActiveSpan) => T | Promise<T>,
  spanOptions: SpanOptions | undefined,
  runtime: WithSpanRuntime,
): Promise<T> {
  return await executeWithSpanSync(name, fn, spanOptions, runtime);
}
