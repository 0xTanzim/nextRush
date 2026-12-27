import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Repository, Service } from '@nextrush/di';
import type { InstanceDecoratorMeta } from '@nextrush/di';
import type { TelemetryObserver } from '@nextrush/types';
import { Controller } from '../decorators.js';
import {
  createServiceTracingVisitor,
  resolveTraceServicesOption,
  visitServiceInstance,
} from '../provider-tracing.js';
import {
  Metric,
  NoTrace,
  Span,
  getProviderTelemetryMetadata,
} from '../telemetry-decorators.js';

const TRACE_KEY = Symbol.for('nr.observeTraceServices');
const SAMPLED_KEY = Symbol.for('nr.observeIsSampled');
const RUN_SYNC_KEY = Symbol.for('nr.observeRunSyncSpan');
const STAGE3_KEY = Symbol.for('nr.providerTelemetryStage3');
const symbolWithMetadata = Symbol as unknown as { metadata?: symbol };
const previousSymbolMetadata = symbolWithMetadata.metadata;

beforeAll(() => {
  if (symbolWithMetadata.metadata === undefined) {
    Object.defineProperty(Symbol, 'metadata', {
      value: Symbol('Symbol.metadata'),
      configurable: true,
    });
  }
});

afterAll(() => {
  if (previousSymbolMetadata === undefined) {
    delete (Symbol as unknown as { metadata?: symbol }).metadata;
  }
});

interface MetricCall {
  readonly name: string;
  readonly value: number;
  readonly kind: string;
}

interface ObserverProbe {
  readonly observer: TelemetryObserver;
  readonly metrics: MetricCall[];
  readonly syncSpans: string[];
}

function makeObserver(
  traceServices: unknown = true,
  sampled = true,
  withSyncSpan = true,
  withMetricSink = true,
): ObserverProbe {
  const metrics: MetricCall[] = [];
  const syncSpans: string[] = [];
  const rec: Record<PropertyKey, unknown> = {
    [TRACE_KEY]: traceServices,
    [SAMPLED_KEY]: () => sampled,
  };
  if (withSyncSpan) {
    rec[RUN_SYNC_KEY] = (name: string, fn: () => unknown) => {
      syncSpans.push(name);
      return fn();
    };
  }
  if (withMetricSink) {
    rec.onMetricRecord = (name: string, value: number, kind: string) => {
      metrics.push({ name, value, kind });
    };
  }
  return { observer: rec as unknown as TelemetryObserver, metrics, syncSpans };
}

function meta(
  target: unknown,
  providerKind: 'class' | 'factory' | 'value' = 'class',
): InstanceDecoratorMeta {
  return {
    token: target as never,
    scope: 'singleton',
    providerKind,
    ...(providerKind === 'class' ? { target: target as never } : {}),
  };
}

function descriptorOf(target: object, key: string): PropertyDescriptor {
  return Object.getOwnPropertyDescriptor(target, key)!;
}

describe('@nextrush/class production hardening', () => {
  it('resolves traceServices from the observer and short-circuits false or missing configuration', () => {
    expect(resolveTraceServicesOption(undefined)).toBe(false);
    expect(resolveTraceServicesOption({} as unknown as TelemetryObserver)).toBe(false);

    const configured = { [TRACE_KEY]: { include: [] } } as unknown as TelemetryObserver;
    expect(resolveTraceServicesOption(configured)).toEqual({ include: [] });

    const probe = makeObserver();
    expect(createServiceTracingVisitor(probe.observer, false)).toBeUndefined();
  });

  it('selects only traceable class providers and honours include/exclude patterns', () => {
    @Controller('/ctrl')
    class CtrlController {
      readonly tag = 'ctrl';
    }

    @Service()
    class TraceableService {
      readonly tag = 'service';
    }

    @Repository()
    class TraceableRepository {
      readonly tag = 'repository';
    }

    @Service()
    @NoTrace()
    class SilenceService {
      readonly tag = 'silent';
    }

    class PlainClass {
      readonly tag = 'plain';
    }

    const visitor = createServiceTracingVisitor(makeObserver().observer, true)!;
    expect(visitor.match?.(meta(CtrlController))).toBe(false);
    expect(visitor.match?.(meta(TraceableService))).toBe(true);
    expect(visitor.match?.(meta(TraceableRepository))).toBe(true);
    expect(visitor.match?.(meta(SilenceService))).toBe(false);
    expect(visitor.match?.(meta(PlainClass))).toBe(false);
    expect(visitor.match?.(meta(TraceableService, 'factory'))).toBe(false);
    expect(
      visitor.match?.({
        token: TraceableService,
        scope: 'singleton',
        providerKind: 'class',
      }),
    ).toBe(false);

    const excluded = createServiceTracingVisitor(makeObserver().observer, {
      exclude: [TraceableService],
    })!;
    expect(excluded.match?.(meta(TraceableService))).toBe(false);
    expect(excluded.match?.(meta(TraceableRepository))).toBe(true);

    const byRegExp = createServiceTracingVisitor(makeObserver().observer, {
      include: [/^TraceableService$/],
    })!;
    expect(byRegExp.match?.(meta(TraceableService))).toBe(true);
    expect(byRegExp.match?.(meta(TraceableRepository))).toBe(false);

    const byPredicate = createServiceTracingVisitor(makeObserver().observer, {
      include: [(ctor) => ctor === TraceableRepository],
    })!;
    expect(byPredicate.match?.(meta(TraceableRepository))).toBe(true);
    expect(byPredicate.match?.(meta(TraceableService))).toBe(false);

    const byConstructor = createServiceTracingVisitor(makeObserver().observer, {
      include: [CtrlController],
    })!;
    expect(byConstructor.match?.(meta(TraceableService))).toBe(false);
  });

  it('wraps service methods with exact span (sampled) and metric (counter/histogram) semantics', () => {
    @Service()
    class WorkerService {
      @Span('worker.run')
      @Metric('worker_runs_total', { kind: 'counter' })
      run(value: number): number {
        return value + 1;
      }

      @Metric('worker_histogram', { kind: 'histogram', unit: 'ms' })
      measure(): string {
        return 'measured';
      }

      @Span('worker.span_only')
      spanOnly(): string {
        return 'span';
      }

      plain(): string {
        return 'plain';
      }
    }

    const sampled = makeObserver();
    const visitor = createServiceTracingVisitor(sampled.observer, true)!;
    const instance = visitor.visit(new WorkerService(), meta(WorkerService));

    expect(instance).toBeInstanceOf(WorkerService);
    expect(instance.run(1)).toBe(2);
    expect(sampled.syncSpans).toContain('worker.run');
    expect(sampled.metrics).toContainEqual({ name: 'worker_runs_total', value: 1, kind: 'counter' });

    expect(instance.measure()).toBe('measured');
    const histogram = sampled.metrics.find((entry) => entry.name === 'worker_histogram');
    expect(histogram?.kind).toBe('histogram');
    expect(histogram?.value).toBeGreaterThanOrEqual(0);

    expect(instance.spanOnly()).toBe('span');
    expect(sampled.syncSpans).toContain('worker.span_only');
    expect(instance.plain()).toBe('plain');

    const unsampled = makeObserver(true, false, true);
    const unsampledVisitor = createServiceTracingVisitor(unsampled.observer, true)!;
    const unsampledInstance = unsampledVisitor.visit(
      new WorkerService(),
      meta(WorkerService),
    );
    expect(unsampledInstance.run(2)).toBe(3);
    expect(unsampled.syncSpans).toEqual([]);
    expect(unsampled.metrics).toContainEqual({
      name: 'worker_runs_total',
      value: 1,
      kind: 'counter',
    });
    expect(unsampledInstance.spanOnly()).toBe('span');
    expect(unsampled.metrics.some((entry) => entry.name === 'worker.span_only')).toBe(false);
  });

  it('records metrics on async resolution and rejection and on synchronous throws', async () => {
    @Service()
    class AsyncService {
      @Metric('async_ok', { kind: 'counter' })
      async ok(): Promise<number> {
        await new Promise((resolve) => setTimeout(resolve, 1));
        return 1;
      }

      @Metric('async_bad', { kind: 'counter' })
      async bad(): Promise<never> {
        await new Promise((resolve) => setTimeout(resolve, 1));
        throw new Error('async failure');
      }

      @Metric('sync_bad', { kind: 'counter' })
      boom(): never {
        throw new Error('sync failure');
      }
    }

    const probe = makeObserver(true, false, false);
    const visitor = createServiceTracingVisitor(probe.observer, true)!;
    const instance = visitor.visit(new AsyncService(), meta(AsyncService));

    await expect(instance.ok()).resolves.toBe(1);
    await expect(instance.bad()).rejects.toThrow('async failure');
    expect(() => instance.boom()).toThrow('sync failure');
    expect(probe.metrics.map((entry) => entry.name).sort()).toEqual([
      'async_bad',
      'async_ok',
      'sync_bad',
    ]);
  });

  it('leaves non-object and already-wrapped instances untouched', () => {
    @Service()
    class SimpleService {
      value(): number {
        return 1;
      }
    }
    const probe = makeObserver();
    const visitor = createServiceTracingVisitor(probe.observer, true)!;

    expect(visitServiceInstance(null as never, SimpleService, probe.observer)).toBeNull();
    expect(visitServiceInstance(42 as never, SimpleService, probe.observer)).toBe(42);
    expect(visitor.visit({} as never, meta(SimpleService, 'value'))).toEqual({});

    const instance = new SimpleService();
    expect(visitor.visit(instance, meta(SimpleService))).toBe(instance);
    expect(visitor.visit(instance, meta(SimpleService))).toBe(instance);
    expect(instance.value()).toBe(1);
  });

  it('merges legacy provider telemetry metadata across an inheritance chain', () => {
    class BaseService {
      inherited(): string {
        return 'inherited';
      }
      overridden(): string {
        return 'base';
      }
    }
    class ChildService extends BaseService {
      overridden(): string {
        return 'child';
      }
    }

    (Span('base.class') as unknown as (target: object) => void)(BaseService);
    (Metric('base_metric', { kind: 'counter' }) as unknown as (
      target: object,
      key: string,
      descriptor: PropertyDescriptor,
    ) => void)(BaseService.prototype, 'inherited', descriptorOf(BaseService.prototype, 'inherited'));
    (Span('child.overridden') as unknown as (
      target: object,
      key: string,
      descriptor: PropertyDescriptor,
    ) => void)(
      ChildService.prototype,
      'overridden',
      descriptorOf(ChildService.prototype, 'overridden'),
    );
    (Metric('child_metric') as unknown as (target: object) => void)(ChildService);

    const merged = getProviderTelemetryMetadata(ChildService)!;
    expect(merged.classSpan?.name).toBe('base.class');
    expect(merged.classMetric?.name).toBe('child_metric');
    expect(merged.methods.get('inherited')?.metric?.name).toBe('base_metric');
    expect(merged.methods.get('overridden')?.span?.name).toBe('child.overridden');

    expect(getProviderTelemetryMetadata(class Untouched {
      readonly tag = 'untouched';
    })).toBeUndefined();
  });

  it('reads stage-3 metadata for class and method decorators, including inherited clones', () => {
    class Stage3Service {
      go(): string {
        return 'go';
      }
    }
    const stageMeta = Object.create(null) as Record<PropertyKey, unknown>;
    (Stage3Service as unknown as Record<PropertyKey, unknown>)[symbolWithMetadata.metadata!] = stageMeta;

    (Span('stage3.class') as unknown as (target: object, ctx: unknown) => void)(Stage3Service, {
      kind: 'class',
      name: 'Stage3Service',
      metadata: stageMeta,
    });
    (Metric('stage3_metric', { kind: 'counter' }) as unknown as (
      target: object,
      ctx: unknown,
    ) => void)(Stage3Service, { kind: 'class', name: 'Stage3Service', metadata: stageMeta });
    (NoTrace() as unknown as (target: object, ctx: unknown) => void)(Stage3Service, {
      kind: 'class',
      name: 'Stage3Service',
      metadata: stageMeta,
    });

    const classRecord = getProviderTelemetryMetadata(Stage3Service)!;
    expect(classRecord.classSpan?.name).toBe('stage3.class');
    expect(classRecord.classMetric?.name).toBe('stage3_metric');
    expect(classRecord.classNoTrace).toBe(true);

    (Span('stage3.method') as unknown as (target: object, ctx: unknown) => void)(
      Stage3Service.prototype,
      { kind: 'method', name: 'go', metadata: stageMeta },
    );
    (Metric('stage3_method_metric') as unknown as (target: object, ctx: unknown) => void)(
      Stage3Service.prototype,
      { kind: 'method', name: 'go', metadata: stageMeta },
    );
    (NoTrace() as unknown as (target: object, ctx: unknown) => void)(Stage3Service.prototype, {
      kind: 'method',
      name: 'go',
      metadata: stageMeta,
    });

    const methodRecord = getProviderTelemetryMetadata(Stage3Service)!;
    expect(methodRecord.methods.get('go')).toMatchObject({
      span: { name: 'stage3.method' },
      metric: { name: 'stage3_method_metric' },
      noTrace: true,
    });

    (Span('ignored') as unknown as (target: object, ctx: unknown) => void)(Stage3Service, {
      kind: 'class',
      name: undefined,
      metadata: undefined,
    });
    (Span('ignored.method') as unknown as (target: object, ctx: unknown) => void)(
      Stage3Service.prototype,
      { kind: 'method', name: undefined, metadata: stageMeta },
    );

    class ParentStage3 {
      readonly tag = 'parent';
    }
    class ChildStage3 {
      readonly tag = 'child';
    }
    const parentMeta = Object.create(null) as Record<PropertyKey, unknown>;
    const childMeta = Object.create(parentMeta) as Record<PropertyKey, unknown>;
    (ParentStage3 as unknown as Record<PropertyKey, unknown>)[symbolWithMetadata.metadata!] = parentMeta;
    (ChildStage3 as unknown as Record<PropertyKey, unknown>)[symbolWithMetadata.metadata!] = childMeta;

    (Span('parent.class') as unknown as (target: object, ctx: unknown) => void)(ParentStage3, {
      kind: 'class',
      name: 'ParentStage3',
      metadata: parentMeta,
    });
    (Span('child.class') as unknown as (target: object, ctx: unknown) => void)(ChildStage3, {
      kind: 'class',
      name: 'ChildStage3',
      metadata: childMeta,
    });

    const parentRecord = parentMeta[STAGE3_KEY] as { classSpan?: { name?: string } };
    const childRecord = childMeta[STAGE3_KEY] as { classSpan?: { name?: string } };
    expect(childRecord).not.toBe(parentRecord);
    expect(parentRecord.classSpan?.name).toBe('parent.class');
    expect(childRecord.classSpan?.name).toBe('child.class');
  });
});
