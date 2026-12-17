import {
  CLASS_METRIC_METADATA_KEY,
  CLASS_NO_TRACE_METADATA_KEY,
  CLASS_SPAN_METADATA_KEY,
  PROVIDER_TELEMETRY_STAGE3_KEY,
} from '@nextrush/types/symbols';
import { SetMetadata } from './decorators.js';
import type { DualClassAndMethodDecorator, Stage3DecoratorContextMeta } from './types.js';

export const SPAN_METADATA_KEY = CLASS_SPAN_METADATA_KEY;
export const METRIC_METADATA_KEY = CLASS_METRIC_METADATA_KEY;
export const NO_TRACE_METADATA_KEY = CLASS_NO_TRACE_METADATA_KEY;
export { PROVIDER_TELEMETRY_STAGE3_KEY };

export interface SpanDecoratorOptions {
  readonly kind?: 'INTERNAL' | 'SERVER' | 'CLIENT';
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

export interface SpanMetadata {
  readonly name?: string;
  readonly options?: SpanDecoratorOptions;
}

export interface MetricDecoratorOptions {
  readonly kind?: 'counter' | 'histogram';
  readonly unit?: string;
  readonly description?: string;
  readonly labels?: Readonly<Record<string, string | number | boolean>>;
}

export interface MetricMetadata {
  readonly name: string;
  readonly options?: MetricDecoratorOptions;
}

export interface MethodTelemetryMeta {
  span?: SpanMetadata;
  metric?: MetricMetadata;
  noTrace?: boolean;
}

export interface ProviderTelemetryMeta {
  classSpan?: SpanMetadata;
  classMetric?: MetricMetadata;
  classNoTrace?: boolean;
  methods: Map<string | symbol, MethodTelemetryMeta>;
}

const providerTelemetryStore = new WeakMap<object, ProviderTelemetryMeta>();

function getOrCreateProviderMeta(ctor: object): ProviderTelemetryMeta {
  let rec = providerTelemetryStore.get(ctor);
  if (!rec) {
    rec = { methods: new Map() };
    providerTelemetryStore.set(ctor, rec);
  }
  return rec;
}

function getOrCreateStage3ProviderMeta(metaObj: Record<PropertyKey, unknown>): ProviderTelemetryMeta {
  if (Object.hasOwn(metaObj, PROVIDER_TELEMETRY_STAGE3_KEY)) {
    return metaObj[PROVIDER_TELEMETRY_STAGE3_KEY] as ProviderTelemetryMeta;
  }
  const inherited = metaObj[PROVIDER_TELEMETRY_STAGE3_KEY] as ProviderTelemetryMeta | undefined;
  const fresh: ProviderTelemetryMeta = {
    classSpan: inherited?.classSpan,
    classMetric: inherited?.classMetric,
    classNoTrace: inherited?.classNoTrace,
    methods: new Map(
      inherited ? Array.from(inherited.methods.entries(), ([k, v]) => [k, { ...v }]) : [],
    ),
  };
  metaObj[PROVIDER_TELEMETRY_STAGE3_KEY] = fresh;
  return fresh;
}

function isStage3Ctx(value: unknown): value is Stage3DecoratorContextMeta {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    typeof (value as { kind?: unknown }).kind === 'string'
  );
}

function recordProviderMeta(
  target: object,
  propertyKeyOrContext: string | symbol | Stage3DecoratorContextMeta | undefined,
  apply: (entry: { classTarget?: ProviderTelemetryMeta; methodTarget?: MethodTelemetryMeta }) => void,
): void {
  if (isStage3Ctx(propertyKeyOrContext)) {
    const metaObj = propertyKeyOrContext.metadata;
    if (!metaObj) return;
    const rec = getOrCreateStage3ProviderMeta(metaObj);
    if (propertyKeyOrContext.kind === 'class') {
      apply({ classTarget: rec });
    } else if (propertyKeyOrContext.name !== undefined) {
      let m = rec.methods.get(propertyKeyOrContext.name);
      if (!m) {
        m = {};
        rec.methods.set(propertyKeyOrContext.name, m);
      }
      apply({ methodTarget: m });
    }
    return;
  }

  if (propertyKeyOrContext === undefined) {
    const rec = getOrCreateProviderMeta(target);
    apply({ classTarget: rec });
    return;
  }

  const ctor = target.constructor;
  const rec = getOrCreateProviderMeta(ctor);
  let m = rec.methods.get(propertyKeyOrContext);
  if (!m) {
    m = {};
    rec.methods.set(propertyKeyOrContext, m);
  }
  apply({ methodTarget: m });
}

export function getProviderTelemetryMetadata(ctor: object): ProviderTelemetryMeta | undefined {
  const symMeta = (Symbol as { readonly metadata?: symbol }).metadata;
  const stage3Map =
    symMeta !== undefined
      ? ((ctor as Record<PropertyKey, unknown>)[symMeta] as Record<PropertyKey, unknown> | undefined)
      : undefined;
  const stage3Rec = stage3Map?.[PROVIDER_TELEMETRY_STAGE3_KEY] as ProviderTelemetryMeta | undefined;

  const chain: ProviderTelemetryMeta[] = [];
  let cur: object | null = ctor;
  while (cur !== null && cur !== Function.prototype && cur !== Object.prototype) {
    const rec = providerTelemetryStore.get(cur);
    if (rec) chain.unshift(rec);
    cur = Object.getPrototypeOf(cur) as object | null;
  }
  if (stage3Rec) chain.push(stage3Rec);
  if (chain.length === 0) return undefined;

  const merged: ProviderTelemetryMeta = { methods: new Map() };
  for (const part of chain) {
    if (part.classSpan !== undefined) merged.classSpan = part.classSpan;
    if (part.classMetric !== undefined) merged.classMetric = part.classMetric;
    if (part.classNoTrace !== undefined) merged.classNoTrace = part.classNoTrace;
    for (const [k, v] of part.methods) {
      const existing = merged.methods.get(k);
      merged.methods.set(k, existing ? { ...existing, ...v } : { ...v });
    }
  }
  return merged;
}

export function Span(name?: string, options?: SpanDecoratorOptions): DualClassAndMethodDecorator {
  const meta: SpanMetadata = { name, options };
  const ctrlDecorator = SetMetadata(SPAN_METADATA_KEY, meta);
  return ((target: object, propertyKeyOrContext?: string | symbol | Stage3DecoratorContextMeta, descriptor?: PropertyDescriptor) => {
    recordProviderMeta(target, propertyKeyOrContext, ({ classTarget, methodTarget }) => {
      if (classTarget) classTarget.classSpan = meta;
      if (methodTarget) methodTarget.span = meta;
    });
    return (ctrlDecorator as (...args: unknown[]) => unknown)(target, propertyKeyOrContext, descriptor);
  }) as DualClassAndMethodDecorator;
}

export function Metric(name: string, options?: MetricDecoratorOptions): DualClassAndMethodDecorator {
  const meta: MetricMetadata = { name, options };
  const ctrlDecorator = SetMetadata(METRIC_METADATA_KEY, meta);
  return ((target: object, propertyKeyOrContext?: string | symbol | Stage3DecoratorContextMeta, descriptor?: PropertyDescriptor) => {
    recordProviderMeta(target, propertyKeyOrContext, ({ classTarget, methodTarget }) => {
      if (classTarget) classTarget.classMetric = meta;
      if (methodTarget) methodTarget.metric = meta;
    });
    return (ctrlDecorator as (...args: unknown[]) => unknown)(target, propertyKeyOrContext, descriptor);
  }) as DualClassAndMethodDecorator;
}

export function NoTrace(): DualClassAndMethodDecorator {
  const ctrlDecorator = SetMetadata(NO_TRACE_METADATA_KEY, true);
  return ((target: object, propertyKeyOrContext?: string | symbol | Stage3DecoratorContextMeta, descriptor?: PropertyDescriptor) => {
    recordProviderMeta(target, propertyKeyOrContext, ({ classTarget, methodTarget }) => {
      if (classTarget) classTarget.classNoTrace = true;
      if (methodTarget) methodTarget.noTrace = true;
    });
    return (ctrlDecorator as (...args: unknown[]) => unknown)(target, propertyKeyOrContext, descriptor);
  }) as DualClassAndMethodDecorator;
}
