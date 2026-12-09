export const OTEL_SEMCONV_SCHEMA_URL = 'https://opentelemetry.io/schemas/1.31.0';

export const OTEL_INSTRUMENTATION_SCOPE_NAME = '@nextrush/otel';
export const OTEL_INSTRUMENTATION_SCOPE_VERSION = '1.0.0';

export type AttributePrimitive = string | number | boolean;

export interface KeyValueIR {
  readonly key: string;
  readonly value: AttributePrimitive;
}

export interface ResourceIR {
  readonly attributes: readonly KeyValueIR[];
  readonly schemaUrl?: string;
}

export interface ScopeIR {
  readonly name: string;
  readonly version?: string;
  readonly schemaUrl?: string;
}

export type SpanKindIR = 'INTERNAL' | 'SERVER' | 'CLIENT' | 'PRODUCER' | 'CONSUMER';

export type SpanStatusCodeIR = 'UNSET' | 'OK' | 'ERROR';

export interface SpanEventIR {
  readonly name: string;
  readonly timeUnixNano: bigint;
  readonly attributes?: readonly KeyValueIR[];
}

export interface SpanLinkIR {
  readonly traceId: string;
  readonly spanId: string;
  readonly traceState?: string;
  readonly attributes?: readonly KeyValueIR[];
}

export interface SpanStatusIR {
  readonly code: SpanStatusCodeIR;
  readonly message?: string;
}

export interface SpanIR {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly traceState?: string;
  readonly name: string;
  readonly kind: SpanKindIR;
  readonly startTimeUnixNano: bigint;
  readonly endTimeUnixNano: bigint;
  readonly attributes: readonly KeyValueIR[];
  readonly events?: readonly SpanEventIR[];
  readonly links?: readonly SpanLinkIR[];
  readonly status: SpanStatusIR;
  readonly droppedAttributesCount?: number;
  readonly droppedEventsCount?: number;
}

export interface SpanBatchIR {
  readonly resource: ResourceIR;
  readonly scope: ScopeIR;
  readonly spans: readonly SpanIR[];
}

export interface ExemplarIR {
  readonly filteredAttributes: readonly KeyValueIR[];
  readonly timeUnixNano: bigint;
  readonly value: number;
  readonly spanId: string;
  readonly traceId: string;
}

export interface HistogramDataPointIR {
  readonly attributes: readonly KeyValueIR[];
  readonly startTimeUnixNano: bigint;
  readonly timeUnixNano: bigint;
  readonly count: number;
  readonly sum: number;
  readonly min?: number;
  readonly max?: number;
  readonly bucketCounts: readonly number[];
  readonly explicitBounds: readonly number[];
  readonly exemplars?: readonly ExemplarIR[];
}

export interface NumberDataPointIR {
  readonly attributes: readonly KeyValueIR[];
  readonly startTimeUnixNano: bigint;
  readonly timeUnixNano: bigint;
  readonly value: number;
  readonly isInt?: boolean;
  readonly exemplars?: readonly ExemplarIR[];
}

export type MetricTypeIR = 'histogram' | 'sum' | 'gauge';
export type AggregationTemporalityIR = 'CUMULATIVE' | 'DELTA';

export interface MetricIR {
  readonly name: string;
  readonly description?: string;
  readonly unit?: string;
  readonly type: MetricTypeIR;
  readonly aggregationTemporality?: AggregationTemporalityIR;
  readonly isMonotonic?: boolean;
  readonly histogramPoints?: readonly HistogramDataPointIR[];
  readonly numberPoints?: readonly NumberDataPointIR[];
}

export interface MetricBatchIR {
  readonly resource: ResourceIR;
  readonly scope: ScopeIR;
  readonly metrics: readonly MetricIR[];
}

export interface LogRecordIR {
  readonly timeUnixNano: bigint;
  readonly severityNumber?: number;
  readonly severityText?: string;
  readonly body: AttributePrimitive;
  readonly attributes?: readonly KeyValueIR[];
  readonly traceId?: string;
  readonly spanId?: string;
}

export interface LogBatchIR {
  readonly resource: ResourceIR;
  readonly scope: ScopeIR;
  readonly logs: readonly LogRecordIR[];
}

export interface ProfileValueTypeIR {
  readonly type: string;
  readonly unit: string;
}

export interface ProfileFunctionIR {
  readonly name: string;
  readonly systemName?: string;
  readonly filename?: string;
  readonly startLine?: number;
}

export interface ProfileLineIR {
  readonly functionIndex: number;
  readonly line?: number;
  readonly column?: number;
}

export interface ProfileLocationIR {
  readonly mappingIndex?: number;
  readonly address?: bigint;
  readonly lines?: readonly ProfileLineIR[];
}

export interface ProfileSampleIR {
  readonly locationIndices: readonly number[];
  readonly values: readonly number[];
  readonly attributes?: readonly KeyValueIR[];
  readonly traceId?: string;
  readonly spanId?: string;
  readonly timestampsUnixNano?: readonly bigint[];
}

export interface ProfileBatchIR {
  readonly resource: ResourceIR;
  readonly scope: ScopeIR;
  readonly format: string;
  readonly payload: Uint8Array;
  readonly startTimeUnixNano: bigint;
  readonly endTimeUnixNano: bigint;
  readonly durationUnixNano?: bigint;
  readonly sampleType?: readonly ProfileValueTypeIR[];
  readonly samples?: readonly ProfileSampleIR[];
  readonly locations?: readonly ProfileLocationIR[];
  readonly functions?: readonly ProfileFunctionIR[];
  readonly stringTable?: readonly string[];
  readonly attributes?: readonly KeyValueIR[];
  readonly profileId?: string;
}
