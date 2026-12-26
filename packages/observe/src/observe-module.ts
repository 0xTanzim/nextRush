import {
  computeErrorFingerprint,
  getAmbientObserveHandle,
  isSampledTraceActive,
  type ActiveSpan,
  type CorrelatedLogRecord,
  type LogCorrelation,
  type MetricLabels,
  type SpanOptions,
} from '@nextrush/telemetry';
import {
  OBSERVE_ASYNC_FACTORY_KEY,
  OBSERVE_MODULE_HANDLE_KEY,
} from '@nextrush/stage-meta';
import { getActiveObserveHandle } from './observe-als';
import {
  getDefaultObserveHandle,
  NOOP_SPAN,
  observe,
  type ObserveContextInput,
  type ObserveHandle,
  type ObserveOptions,
  type SpanAttributes,
} from './observe-handle';
import { wrapObjectMethods } from './observe-wrap-object';

function ObserveModuleHost(): void {
  return;
}

export const ObserveModule = {
  forRoot(serviceOrOptions?: string | ObserveOptions): Record<PropertyKey, unknown> {
    const handle = observe(serviceOrOptions);
    return {
      module: ObserveModuleHost,
      global: true,
      providers: [],
      exports: [],
      [OBSERVE_MODULE_HANDLE_KEY]: handle,
    };
  },

  forRootAsync(options: {
    readonly useFactory: (...deps: never[]) => ObserveOptions | string | Promise<ObserveOptions | string>;
    readonly deps?: readonly unknown[];
    readonly inject?: readonly unknown[];
  }): Record<PropertyKey, unknown> | Promise<Record<PropertyKey, unknown>> {
    if (options.inject !== undefined && options.inject.length > 0) {
      return {
        module: ObserveModuleHost,
        global: true,
        providers: [],
        exports: [],
        [OBSERVE_ASYNC_FACTORY_KEY]: {
          inject: options.inject,
          useFactory: options.useFactory,
          createHandle: observe,
        },
      };
    }
    return Promise.resolve(options.useFactory(...((options.deps ?? []) as never[]))).then((resolved) =>
      ObserveModule.forRoot(resolved),
    );
  },
};

function getActiveOrDefaultHandle(): ObserveHandle | undefined {
  return (
    (getAmbientObserveHandle() as ObserveHandle | undefined) ??
    getActiveObserveHandle() ??
    getDefaultObserveHandle()
  );
}

export function trace<T>(
  name: string,
  fn: (span: ActiveSpan) => T,
  attrsOrOpts?: SpanAttributes | SpanOptions,
): T {
  const handle = getActiveOrDefaultHandle();
  if (!handle) return fn(NOOP_SPAN);
  return handle.trace(name, fn, attrsOrOpts);
}

export function wrap<T extends (...args: never[]) => unknown>(fn: T, name?: string): T;
export function wrap<T extends Record<string, unknown>>(namespace: string, target: T): T;
export function wrap(first: unknown, second?: unknown): unknown {
  if (typeof first === 'string' && typeof second === 'object' && second !== null) {
    const handle = getActiveOrDefaultHandle();
    if (handle !== undefined) {
      return handle.wrap(first, second as Record<string, unknown>);
    }
    return wrapObjectMethods(
      second,
      (fn, name) => wrap<(...args: never[]) => unknown>(fn, name),
      first,
    );
  }
  const fn = first as (...args: never[]) => unknown;
  const spanName = (second as string | undefined) ?? (fn.name || 'anonymous');
  return function (this: unknown, ...args: unknown[]): unknown {
    if (!isSampledTraceActive()) {
      return Reflect.apply(fn, this, args);
    }
    const handle = getActiveOrDefaultHandle();
    if (!handle) {
      return Reflect.apply(fn, this, args);
    }
    return handle.trace<unknown>(spanName, () => Reflect.apply(fn, this, args) as unknown, { 'code.function.name': spanName });
  };
}

export function tracedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const handle = getActiveOrDefaultHandle();
  if (!handle) return globalThis.fetch(input, init);
  return handle.fetch(input, init);
}

export function captureError(
  error: unknown,
  tags?: Readonly<Record<string, string | number | boolean>>,
): string {
  const handle = getActiveOrDefaultHandle();
  if (!handle) return computeErrorFingerprint(error);
  return handle.captureError(error, tags);
}

export function setContext(context: ObserveContextInput): void {
  getActiveOrDefaultHandle()?.setContext(context);
}

export function logContext(): LogCorrelation | undefined {
  return getActiveOrDefaultHandle()?.logContext();
}

export function emitLog(
  level: CorrelatedLogRecord['severityText'],
  message: string,
  attributes?: Readonly<Record<string, string | number | boolean>>,
): void {
  getActiveOrDefaultHandle()?.emitLog(level, message, attributes);
}

export function count(name: string, value = 1, labels?: MetricLabels): void {
  getActiveOrDefaultHandle()?.count(name, value, labels);
}

export function timing(name: string, durationMs: number, labels?: MetricLabels): void {
  getActiveOrDefaultHandle()?.timing(name, durationMs, labels);
}

export function runBackground<T>(name: string, fn: (span: ActiveSpan) => T): T {
  const handle = getActiveOrDefaultHandle();
  if (!handle) return fn(NOOP_SPAN);
  return handle.runBackground(name, fn);
}
