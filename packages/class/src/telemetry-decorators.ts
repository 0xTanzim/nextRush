import { SetMetadata } from './decorators.js';
import type { DualClassAndMethodDecorator } from './types.js';

export const SPAN_METADATA_KEY = Symbol.for('nr.classSpan');
export const METRIC_METADATA_KEY = Symbol.for('nr.classMetric');

export interface SpanDecoratorOptions {
  readonly kind?: 'INTERNAL' | 'SERVER' | 'CLIENT';
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

export interface SpanMetadata {
  readonly name?: string;
  readonly options?: SpanDecoratorOptions;
}

export interface MetricDecoratorOptions {
  readonly unit?: string;
  readonly description?: string;
  readonly labels?: Readonly<Record<string, string | number | boolean>>;
}

export interface MetricMetadata {
  readonly name: string;
  readonly options?: MetricDecoratorOptions;
}

export function Span(name?: string, options?: SpanDecoratorOptions): DualClassAndMethodDecorator {
  const meta: SpanMetadata = { name, options };
  return SetMetadata(SPAN_METADATA_KEY, meta);
}

export function Metric(name: string, options?: MetricDecoratorOptions): DualClassAndMethodDecorator {
  const meta: MetricMetadata = { name, options };
  return SetMetadata(METRIC_METADATA_KEY, meta);
}
