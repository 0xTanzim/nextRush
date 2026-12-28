import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import { isThenable } from '@nextrush/http-codec/thenable';
import { TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import { getTraceContext } from './endpoints';
import { scrubSecretString, type Redactor } from './redactor';
import {
  type ActiveSpan,
  type SpanEventRecord,
  type SpanExportRecord,
  type SpanLinkRecord,
  type SpanOptions,
  type TelemetrySink,
} from './types';
import { generateSpanId, generateTraceId } from './w3c-codec';

const DEFAULT_MAX_EVENTS_PER_SPAN = 32;
const DEFAULT_MAX_ATTRIBUTES_PER_SPAN = 64;

export interface DescribedThrown {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  readonly status?: number;
  readonly code?: string;
}

function safeReadStringProp(obj: unknown, key: string): string | undefined {
  try {
    const val = (obj as Record<string, unknown>)[key];
    return typeof val === 'string' ? val : undefined;
  } catch {
    return undefined;
  }
}

function safeReadNumberProp(obj: unknown, key: string): number | undefined {
  try {
    const val = (obj as Record<string, unknown>)[key];
    return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
  } catch {
    return undefined;
  }
}

function safeToString(err: unknown): string {
  if (typeof err === 'string') return err;
  if (typeof err === 'symbol') return err.toString();
  if (err === null) return 'null';
  if (err === undefined) return 'undefined';
  try {
    if (typeof err === 'object') return Object.prototype.toString.call(err);
    if (typeof err === 'number' || typeof err === 'boolean' || typeof err === 'bigint') return String(err);
    if (typeof err === 'function') return Function.prototype.toString.call(err);
    return '[object]';
  } catch {
    return '[Unprintable thrown value]';
  }
}

export function describeThrownRecord(err: unknown): DescribedThrown {
  if (err instanceof Error) {
    const name = safeReadStringProp(err, 'name') ?? 'Error';
    const message = safeReadStringProp(err, 'message') ?? safeToString(err);
    const stack = safeReadStringProp(err, 'stack');
    const status = safeReadNumberProp(err, 'status') ?? safeReadNumberProp(err, 'statusCode');
    const code = safeReadStringProp(err, 'code');
    return { name, message, stack, status, code };
  }
  if (typeof err === 'object' && err !== null) {
    const name = safeReadStringProp(err, 'name') ?? 'NonErrorObject';
    const message = safeReadStringProp(err, 'message') ?? safeToString(err);
    const stack = safeReadStringProp(err, 'stack');
    const status = safeReadNumberProp(err, 'status') ?? safeReadNumberProp(err, 'statusCode');
    const code = safeReadStringProp(err, 'code');
    return { name, message, stack, status, code };
  }
  return {
    name: typeof err,
    message: safeToString(err),
  };
}

export function toSpanError(err: unknown): Error {
  if (err instanceof Error) return err;
  const described = describeThrownRecord(err);
  let cause: unknown;
  if (typeof err === 'object' && err !== null) {
    try {
      cause = (err as { cause?: unknown }).cause;
    } catch {
      cause = undefined;
    }
  }
  const wrapped = new Error(described.message, cause !== undefined ? { cause } : undefined);
  wrapped.name = described.name;
  if (described.code !== undefined) {
    (wrapped as Error & { code?: string }).code = described.code;
  }
  if (described.status !== undefined) {
    (wrapped as Error & { status?: number }).status = described.status;
  }
  return wrapped;
}

export function unwrapErrorChain(root: unknown, maxDepth = 5): readonly Error[] {
  if (root === undefined || root === null) return [];
  const cap = Math.max(1, Math.min(maxDepth, 16));
  const seen = new Set<unknown>();
  const out: Error[] = [];
  const queue: { readonly node: unknown; readonly depth: number }[] = [{ node: root, depth: 0 }];
  let head = 0;

  while (head < queue.length && out.length < 16) {
    const current = queue[head++]!;
    const node = current.node;
    if (node === null || node === undefined) continue;
    if (typeof node === 'object') {
      if (seen.has(node)) continue;
      seen.add(node);
    }
    out.push(toSpanError(node));
    if (current.depth >= cap) continue;

    if (typeof node === 'object') {
      const rec = node as {
        error?: unknown;
        suppressed?: unknown;
        errors?: unknown;
        cause?: unknown;
      };
      try {
        if (rec.error !== undefined) queue.push({ node: rec.error, depth: current.depth + 1 });
      } catch {
        void 0;
      }
      try {
        if (rec.suppressed !== undefined) queue.push({ node: rec.suppressed, depth: current.depth + 1 });
      } catch {
        void 0;
      }
      try {
        if (Array.isArray(rec.errors)) {
          for (let i = 0; i < rec.errors.length && i < 8; i++) {
            queue.push({ node: rec.errors[i], depth: current.depth + 1 });
          }
        }
      } catch {
        void 0;
      }
      try {
        if (rec.cause !== undefined) {
          queue.push({ node: rec.cause, depth: current.depth + 1 });
        }
      } catch {
        void 0;
      }
    }
  }

  return out;
}

export interface ActiveSpanContextRef {
  readonly traceId: string;
  readonly spanId: string;
  readonly sampled: boolean;
  readonly traceState?: string;
  readonly activeSpanIds?: string[];
  readonly observeHandle?: unknown;
  readonly requestSeqId?: number;
}

export type CpuTimeReader = () => number | undefined;

export interface SpanRecordBuildInput {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly traceState?: string;
  readonly name: string;
  readonly kind: 'SERVER' | 'CLIENT' | 'INTERNAL' | 'PRODUCER' | 'CONSUMER';
  readonly startTimeMs: number;
  readonly durationMs: number;
  readonly statusCode: number;
  readonly error?: boolean;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
  readonly trustedStaticAttrs?: boolean;
  readonly events?: readonly SpanEventRecord[];
  readonly links?: readonly SpanLinkRecord[];
  readonly droppedAttributesCount?: number;
  readonly droppedEventsCount?: number;
  readonly maxAttributesPerSpan?: number;
  readonly maxEventsPerSpan?: number;
  readonly redactor?: Redactor;
}

export function buildSpanRecord(input: SpanRecordBuildInput): SpanExportRecord {
  let attrs =
    input.trustedStaticAttrs === true || input.redactor === undefined
      ? input.attributes
      : input.redactor.redactAttributes(input.attributes);
  let droppedAttributesCount = input.droppedAttributesCount ?? 0;
  if (attrs !== undefined && input.maxAttributesPerSpan !== undefined && input.maxAttributesPerSpan > 0) {
    const keys = Object.keys(attrs);
    if (keys.length > input.maxAttributesPerSpan) {
      const capped: Record<string, string | number | boolean> = {};
      for (let i = 0; i < input.maxAttributesPerSpan; i++) {
        const k = keys[i];
        if (k === undefined) continue;
        const v = attrs[k];
        if (v !== undefined) capped[k] = v;
      }
      droppedAttributesCount += keys.length - input.maxAttributesPerSpan;
      attrs = capped;
    }
  }

  let events = input.events;
  let droppedEventsCount = input.droppedEventsCount ?? 0;
  if (events !== undefined && input.maxEventsPerSpan !== undefined && input.maxEventsPerSpan > 0) {
    if (events.length > input.maxEventsPerSpan) {
      droppedEventsCount += events.length - input.maxEventsPerSpan;
      events = events.slice(0, input.maxEventsPerSpan);
    }
  }
  if (events !== undefined && input.redactor !== undefined) {
    const redactor = input.redactor;
    events = events.map((ev) =>
      ev.attributes !== undefined
        ? { ...ev, attributes: redactor.redactAttributes(ev.attributes) }
        : ev,
    );
  }

  let links = input.links;
  if (links !== undefined && links.length > 0 && input.redactor !== undefined) {
    const redactor = input.redactor;
    links = links.map((link) =>
      link.attributes !== undefined
        ? { ...link, attributes: redactor.redactAttributes(link.attributes) }
        : link,
    );
  }

  return {
    traceId: input.traceId,
    spanId: input.spanId,
    parentSpanId: input.parentSpanId,
    traceState: input.traceState,
    name: input.name,
    kind: input.kind,
    startTimeMs: input.startTimeMs,
    durationMs: input.durationMs,
    statusCode: input.statusCode,
    error: input.error,
    attributes: attrs,
    events: events !== undefined && events.length > 0 ? events : undefined,
    links: links !== undefined && links.length > 0 ? links : undefined,
    droppedAttributesCount: droppedAttributesCount > 0 ? droppedAttributesCount : undefined,
    droppedEventsCount: droppedEventsCount > 0 ? droppedEventsCount : undefined,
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
    const carrier = rec[TELEMETRY_CARRIER_KEY];
    activeStack = carrier?.token?.activeSpanIds;
  } else if (ambientParent?.activeSpanIds !== undefined) {
    activeStack = ambientParent.activeSpanIds;
  }
  const useClsFrame = runtime.runWithActiveSpan !== undefined && sampled;
  const parentSpanId =
    ambientParent?.spanId ??
    (activeStack !== undefined && activeStack.length > 0
      ? activeStack[activeStack.length - 1]
      : ctxParent?.spanId);

  const startMono = runtime.nowMs();
  const startWall = Date.now();
  const safeReadCpuTimeUs = (): number | undefined => {
    try {
      return runtime.readCpuTimeUs?.();
    } catch {
      return undefined;
    }
  };
  const cpuStartUs = sampled && runtime.captureSampledCpuTime ? safeReadCpuTimeUs() : undefined;

  const maxAttrs = runtime.maxAttributesPerSpan ?? DEFAULT_MAX_ATTRIBUTES_PER_SPAN;
  const maxEvents = runtime.maxEventsPerSpan ?? DEFAULT_MAX_EVENTS_PER_SPAN;
  const attrs: Record<string, string | number | boolean> = Object.create(null) as Record<
    string,
    string | number | boolean
  >;
  let attrCount = 0;
  let droppedAttributesCount = 0;
  const events: SpanEventRecord[] = [];
  let droppedEventsCount = 0;
  let statusCode: number | undefined;
  let hasError = false;
  let ended = false;

  const setBoundedAttr = (key: string, value: string | number | boolean): void => {
    if (isForbiddenProtoKey(key)) return;
    if (Object.hasOwn(attrs, key)) {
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
      const primary = describeThrownRecord(err);
      const safePrimaryMsg = runtime.redactor ? scrubSecretString(primary.message) : primary.message;
      setBoundedAttr('error.type', primary.name);
      setBoundedAttr('exception.message', safePrimaryMsg);

      const chain = unwrapErrorChain(err, 5);
      for (const node of chain) {
        const safeMsg = runtime.redactor ? scrubSecretString(node.message) : node.message;
        const safeStack =
          node.stack !== undefined
            ? runtime.redactor
              ? scrubSecretString(node.stack)
              : node.stack
            : undefined;
        pushEvent('exception', {
          'exception.type': node.name,
          'exception.message': safeMsg,
          ...(safeStack !== undefined ? { 'exception.stacktrace': safeStack } : {}),
        });
      }
    },
    end() {
      if (ended) return;
      ended = true;
      const durationMs = Math.max(0, runtime.nowMs() - startMono);
      if (cpuStartUs !== undefined) {
        const cpuEndUs = safeReadCpuTimeUs();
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
        try {
          runtime.onSpan?.(record);
        } catch {
          try {
            runtime.onDrop?.();
          } catch {
            void 0;
          }
        }
        for (const sink of runtime.sinks) {
          try {
            sink.onSpan?.(record);
          } catch {
            try {
              runtime.onDrop?.();
            } catch {
              void 0;
            }
          }
        }
      }
    },
  };

  const pushToStack = !useClsFrame && activeStack !== undefined;
  const cleanupStackAndEnd = (): void => {
    if (pushToStack && activeStack !== undefined) {
      if (activeStack[activeStack.length - 1] === spanId) {
        activeStack.pop();
      } else {
        const idx = activeStack.lastIndexOf(spanId);
        if (idx !== -1) activeStack.splice(idx, 1);
      }
    }
    span.end();
  };

  if (pushToStack && activeStack !== undefined) {
    activeStack.push(spanId);
  }
  const runBody = (): T => fn(span);
  try {
    const result =
      useClsFrame
        ? runtime.runWithActiveSpan(
            {
              traceId,
              spanId,
              sampled,
              ...(ambientParent?.requestSeqId !== undefined
                ? { requestSeqId: ambientParent.requestSeqId }
                : {}),
              ...(ambientParent?.activeSpanIds !== undefined
                ? { activeSpanIds: ambientParent.activeSpanIds }
                : {}),
              ...(traceState !== undefined ? { traceState } : {}),
              ...(ambientParent?.observeHandle !== undefined
                ? { observeHandle: ambientParent.observeHandle }
                : {}),
            },
            runBody,
          )
        : runBody();

    if (isThenable(result)) {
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
