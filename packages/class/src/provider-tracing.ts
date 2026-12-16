import {
  getServiceType,
  type Constructor,
  type InstanceDecoratorMeta,
  type InstanceVisitor,
} from '@nextrush/di';
import type { TelemetryObserver } from '@nextrush/types';
import { getControllerMetadata } from './decorators.js';
import { isPromiseLike } from './response-settler.js';
import {
  getProviderTelemetryMetadata,
  type MethodTelemetryMeta,
} from './telemetry-decorators.js';

export type TraceServicesOption =
  | boolean
  | {
      readonly include?: readonly (Constructor | RegExp | ((ctor: Constructor) => boolean))[];
      readonly exclude?: readonly (Constructor | RegExp | ((ctor: Constructor) => boolean))[];
    };

const SKIPPED_METHODS = new Set<string>([
  'constructor',
  'onInit',
  'onShutdown',
  'onRequestEnd',
  'toJSON',
  'toString',
  'valueOf',
]);

const OBSERVE_TRACE_SERVICES_KEY = Symbol.for('nr.observeTraceServices');
const OBSERVE_SAMPLED_CHECK_KEY = Symbol.for('nr.observeIsSampled');
const OBSERVE_RUN_SYNC_SPAN_KEY = Symbol.for('nr.observeRunSyncSpan');

type SyncSpanRunner = <T>(
  name: string,
  fn: () => T,
  options?: {
    readonly kind?: 'INTERNAL' | 'SERVER' | 'CLIENT';
    readonly attributes?: Readonly<Record<string, string | number | boolean>>;
  },
) => T;

interface CompiledMethodWrapper {
  readonly key: string;
  readonly fn: (this: unknown, ...args: unknown[]) => unknown;
}

const wrappedInstances = new WeakSet<object>();
const compiledClassCache = new WeakMap<
  Constructor,
  WeakMap<TelemetryObserver, readonly CompiledMethodWrapper[]>
>();

function matchesPattern(
  ctor: Constructor,
  patterns: readonly (Constructor | RegExp | ((c: Constructor) => boolean))[],
): boolean {
  for (const p of patterns) {
    if (p === ctor) return true;
    if (p instanceof RegExp) {
      if (p.test(ctor.name)) return true;
    } else if (typeof p === 'function' && p.prototype === undefined) {
      if ((p as (c: Constructor) => boolean)(ctor)) return true;
    }
  }
  return false;
}

export function shouldTraceConstructor(ctor: Constructor, option: TraceServicesOption): boolean {
  if (option === false) return false;
  if (getControllerMetadata(ctor) !== undefined) return false;

  const provMeta = getProviderTelemetryMetadata(ctor);
  if (provMeta?.classNoTrace === true) return false;

  const serviceType = getServiceType(ctor);
  const isTraceableKind =
    serviceType === 'service' ||
    serviceType === 'repository' ||
    (provMeta !== undefined &&
      (provMeta.classSpan !== undefined ||
        provMeta.classMetric !== undefined ||
        provMeta.methods.size > 0));

  if (!isTraceableKind) return false;

  if (typeof option === 'object') {
    if (option.exclude && matchesPattern(ctor, option.exclude)) return false;
    if (option.include && !matchesPattern(ctor, option.include)) return false;
  }
  return true;
}

function collectClassMethods(ctor: Constructor): readonly [string, (...args: unknown[]) => unknown][] {
  const seen = new Set<string>();
  const methods: [string, (...args: unknown[]) => unknown][] = [];
  let proto: object | null = ctor.prototype as object | null;

  while (proto !== null && proto !== Object.prototype) {
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (seen.has(key) || SKIPPED_METHODS.has(key) || key.startsWith('_')) continue;
      seen.add(key);
      const desc = Object.getOwnPropertyDescriptor(proto, key);
      if (!desc || typeof desc.value !== 'function' || desc.get !== undefined || desc.set !== undefined) {
        continue;
      }
      methods.push([key, desc.value as (...args: unknown[]) => unknown]);
    }
    proto = Object.getPrototypeOf(proto) as object | null;
  }
  return methods;
}

function nowMs(): number {
  return typeof globalThis.performance !== 'undefined' && typeof globalThis.performance.now === 'function'
    ? globalThis.performance.now()
    : Date.now();
}

function compileMethodWrappers(
  ctor: Constructor,
  observer: TelemetryObserver,
): readonly CompiledMethodWrapper[] {
  let byObserver = compiledClassCache.get(ctor);
  if (!byObserver) {
    byObserver = new WeakMap();
    compiledClassCache.set(ctor, byObserver);
  }
  const cached = byObserver.get(observer);
  if (cached) return cached;

  const obsRec = observer as unknown as Partial<Record<symbol, unknown>>;
  const isSampledFn = obsRec[OBSERVE_SAMPLED_CHECK_KEY] as (() => boolean) | undefined;
  const runSyncSpan = obsRec[OBSERVE_RUN_SYNC_SPAN_KEY] as SyncSpanRunner | undefined;
  const provMeta = getProviderTelemetryMetadata(ctor);
  const className = ctor.name || 'AnonymousService';
  const rawMethods = collectClassMethods(ctor);
  const compiled: CompiledMethodWrapper[] = [];

  for (const [methodName, origFn] of rawMethods) {
    const methodMeta: MethodTelemetryMeta | undefined = provMeta?.methods.get(methodName);
    if (methodMeta?.noTrace === true) continue;

    const spanMeta = methodMeta?.span ?? provMeta?.classSpan;
    const metricMeta = methodMeta?.metric ?? provMeta?.classMetric;
    const spanName = spanMeta?.name ?? `${className}.${methodName}`;
    const spanKind = spanMeta?.options?.kind ?? 'INTERNAL';
    const baseAttrs: Record<string, string | number | boolean> = {
      ...(spanMeta?.options?.attributes ?? {}),
      'code.namespace': className,
      'code.function.name': methodName,
      'nextrush.stage': 'class.service',
    };
    const metricKind = metricMeta?.options?.kind ?? 'histogram';

    const wrapped = function (this: unknown): unknown {
      const hasMetric = metricMeta !== undefined && observer.onMetricRecord !== undefined;
      const sampled = isSampledFn !== undefined ? isSampledFn() : false;

      if (!sampled && !hasMetric) {
        // oxlint-disable-next-line eslint/prefer-rest-params -- avoids per-call rest array allocation on unsampled fast path
        return Reflect.apply(origFn, this, arguments as unknown as unknown[]);
      }

      // oxlint-disable-next-line eslint/prefer-rest-params -- pairs with argument-forwarding fast path without extra slice unless active
      const args = Array.prototype.slice.call(arguments) as unknown[];

      const start = hasMetric && metricKind === 'histogram' ? nowMs() : 0;
      const recordMetric = (): void => {
        if (!hasMetric) return;
        const val = metricKind === 'counter' ? 1 : Math.max(0, nowMs() - start);
        observer.onMetricRecord?.(metricMeta.name, val, metricKind, metricMeta.options?.labels, {
          unit: metricMeta.options?.unit,
          description: metricMeta.options?.description,
        });
      };

      const invoke = (): unknown => {
        if (sampled && runSyncSpan !== undefined) {
          return runSyncSpan(
            spanName,
            () => Reflect.apply(origFn, this, args),
            { kind: spanKind, attributes: baseAttrs },
          );
        }
        return Reflect.apply(origFn, this, args);
      };

      if (!hasMetric) {
        return invoke();
      }

      try {
        const res = invoke();
        if (isPromiseLike(res)) {
          return Promise.resolve(res).then(
            (val) => {
              recordMetric();
              return val;
            },
            (err: unknown) => {
              recordMetric();
              throw err;
            },
          );
        }
        recordMetric();
        return res;
      } catch (err: unknown) {
        recordMetric();
        throw err;
      }
    };

    compiled.push({ key: methodName, fn: wrapped });
  }

  byObserver.set(observer, compiled);
  return compiled;
}

export function resolveTraceServicesOption(observer: TelemetryObserver | undefined): TraceServicesOption {
  if (!observer) return false;
  const opt = (observer as unknown as Partial<Record<symbol, TraceServicesOption>>)[OBSERVE_TRACE_SERVICES_KEY];
  return opt ?? false;
}

export function visitServiceInstance<T>(
  instance: T,
  ctor: Constructor,
  observer: TelemetryObserver,
): T {
  if (instance === null || typeof instance !== 'object') return instance;
  if (wrappedInstances.has(instance)) return instance;
  wrappedInstances.add(instance);

  const wrappers = compileMethodWrappers(ctor, observer);
  for (const w of wrappers) {
    Object.defineProperty(instance, w.key, {
      value: w.fn,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
  return instance;
}

export function createServiceTracingVisitor(
  observer: TelemetryObserver,
  option: TraceServicesOption,
): InstanceVisitor | undefined {
  if (option === false) return undefined;
  return {
    match(meta: InstanceDecoratorMeta): boolean {
      if (meta.providerKind !== 'class' || meta.target === undefined) return false;
      return shouldTraceConstructor(meta.target, option);
    },
    visit<T>(instance: T, meta: InstanceDecoratorMeta): T {
      if (meta.target === undefined) return instance;
      return visitServiceInstance(instance, meta.target, observer);
    },
  };
}
