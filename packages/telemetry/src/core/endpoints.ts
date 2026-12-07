import type { Context, Middleware, RouteHandler } from '@nextrush/types';

import { TelemetryConfigError, isProductionEnvironment } from './errors';
import {
  MIDDLEWARE_NAME_KEY,
  TELEMETRY_CONTEXT_KEY,
  type EndpointAuthOptions,
  type FetchLike,
  type LogCorrelation,
  type TelemetryInstance,
  type TraceContext,
  type TracedFetchOptions,
} from './types';
import { formatTraceparent, generateSpanId, generateTraceId, serializeBaggage } from './w3c-codec';

export function getTraceContext(ctx: Context | undefined): TraceContext | undefined {
  if (!ctx) return undefined;
  const rec = ctx as unknown as Record<symbol, TraceContext | undefined>;
  const tc = rec[TELEMETRY_CONTEXT_KEY];
  if (tc !== undefined) {
    const lazy = tc as unknown as { readonly materialize?: () => TraceContext };
    if (typeof lazy.materialize === 'function') {
      const materialized = lazy.materialize();
      rec[TELEMETRY_CONTEXT_KEY] = materialized;
      return materialized;
    }
  }
  return tc;
}

export function setTraceContext(ctx: Context, traceCtx: TraceContext): void {
  (ctx as unknown as Record<symbol, TraceContext | undefined>)[TELEMETRY_CONTEXT_KEY] = traceCtx;
}

export function getLogCorrelation(ctx: Context | undefined): LogCorrelation | undefined {
  const traceCtx = getTraceContext(ctx);
  if (!traceCtx) return undefined;
  return {
    trace_id: traceCtx.traceId,
    span_id: traceCtx.spanId,
    trace_flags: (traceCtx.traceFlags & 0xff).toString(16).padStart(2, '0'),
  };
}

export function nameMiddleware<T extends Middleware>(name: string, mw: T): T {
  (mw as unknown as Record<symbol, string>)[MIDDLEWARE_NAME_KEY] = name;
  return mw;
}

export function injectTraceHeaders(
  headers: Headers | Record<string, string>,
  ctx?: Context,
  allowBaggageKeys?: readonly string[],
): Headers | Record<string, string> {
  const traceCtx = getTraceContext(ctx);
  const traceId = traceCtx?.traceId ?? generateTraceId();
  const spanId = traceCtx?.spanId ?? generateSpanId();
  const sampled = traceCtx?.sampled ?? true;
  const traceparent = formatTraceparent(traceId, spanId, sampled);

  const setHeader = (name: string, value: string): void => {
    if (typeof (headers as Headers).set === 'function') {
      (headers as Headers).set(name, value);
    } else {
      (headers as Record<string, string>)[name] = value;
    }
  };

  setHeader('traceparent', traceparent);
  if (traceCtx?.traceState) {
    setHeader('tracestate', traceCtx.traceState);
  }
  if (traceCtx?.baggage) {
    const serialized = serializeBaggage(traceCtx.baggage, allowBaggageKeys);
    if (serialized !== undefined) {
      setHeader('baggage', serialized);
    }
  }
  return headers;
}

function parseFetchTarget(rawUrl: string): {
  readonly redactedUrl: string;
  readonly hostname?: string;
  readonly port?: number;
} {
  const qIdx = rawUrl.indexOf('?');
  const redactedUrl = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
  try {
    const parsed = new URL(rawUrl);
    const port =
      parsed.port.length > 0
        ? Number.parseInt(parsed.port, 10)
        : parsed.protocol === 'https:'
          ? 443
          : parsed.protocol === 'http:'
            ? 80
            : undefined;
    return {
      redactedUrl: `${parsed.origin}${parsed.pathname}`,
      hostname: parsed.hostname || undefined,
      port: port !== undefined && Number.isFinite(port) ? port : undefined,
    };
  } catch {
    return { redactedUrl };
  }
}

export function createTracedFetch(
  baseFetch?: FetchLike,
  defaultOptions: TracedFetchOptions = {},
): FetchLike {
  const fetchFn: FetchLike | undefined =
    baseFetch ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);

  if (!fetchFn) {
    throw new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      'No fetch implementation is available in this environment.',
      'Pass a fetch implementation as the first argument to createTracedFetch(fetch).',
    );
  }

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const mergedHeaders = new Headers(init?.headers);
    const ctx = defaultOptions.ctx;
    const tel = defaultOptions.telemetry;
    const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : undefined) ?? 'GET').toUpperCase();

    if (tel) {
      const targetUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const parsed = parseFetchTarget(targetUrl);
      const spanName =
        defaultOptions.spanName ??
        (parsed.hostname !== undefined ? `${method} ${parsed.hostname}` : method);
      const baseAttrs: Record<string, string | number | boolean> = {
        'http.request.method': method,
        'url.full': parsed.redactedUrl,
      };
      if (parsed.hostname !== undefined) {
        baseAttrs['server.address'] = parsed.hostname;
      }
      if (parsed.port !== undefined) {
        baseAttrs['server.port'] = parsed.port;
      }

      return tel.withSpan(
        spanName,
        async (span) => {
          const parentCtx = getTraceContext(ctx);
          const activeTraceId = span?.traceId ?? parentCtx?.traceId ?? generateTraceId();
          const activeSpanId = span?.spanId ?? parentCtx?.spanId ?? generateSpanId();
          mergedHeaders.set('traceparent', formatTraceparent(activeTraceId, activeSpanId, true));
          if (parentCtx?.traceState) {
            mergedHeaders.set('tracestate', parentCtx.traceState);
          }
          if (parentCtx?.baggage) {
            const serialized = serializeBaggage(parentCtx.baggage);
            if (serialized !== undefined) {
              mergedHeaders.set('baggage', serialized);
            }
          }
          const res = await fetchFn(input, { ...init, headers: mergedHeaders });
          span?.setAttribute?.('http.response.status_code', res.status);
          if (res.status >= 400) {
            span?.setAttribute?.('error.type', String(res.status));
            span?.setStatus?.(res.status, true);
          } else {
            span?.setStatus?.(res.status, false);
          }
          return res;
        },
        {
          kind: 'CLIENT',
          ctx,
          attributes: baseAttrs,
        },
      );
    }

    injectTraceHeaders(mergedHeaders, ctx);
    return fetchFn(input, { ...init, headers: mergedHeaders });
  };
}

export function assertEndpointAuth(
  endpointName: string,
  options: EndpointAuthOptions | undefined,
): void {
  const isProd = isProductionEnvironment(options?.environment);
  if (isProd && typeof options?.authorize !== 'function' && options?.allowUnauthenticatedInProduction !== true) {
    throw new TelemetryConfigError(
      'TELEMETRY_ENDPOINT_UNPROTECTED',
      `Endpoint "${endpointName}" cannot be mounted in production without an authorize(ctx) guard.`,
      'Provide { authorize: (ctx) => ... } or explicitly set { allowUnauthenticatedInProduction: true } for loopback-only sidecar scrapes.',
    );
  }
}

export function createMetricsHandler(
  telemetry: TelemetryInstance,
  options: EndpointAuthOptions = {},
): RouteHandler {
  assertEndpointAuth('/_nextrush/metrics', options);

  return async (ctx: Context): Promise<void> => {
    if (options.authorize) {
      const allowed = await options.authorize(ctx);
      if (!allowed) {
        ctx.status = 403;
        ctx.json({ error: 'Forbidden' }, 403);
        return;
      }
    }

    const formatParam = ctx.query.format;
    const accept = ctx.get('accept') ?? '';
    const wantsJson =
      formatParam === 'json' ||
      (formatParam !== 'prometheus' &&
        formatParam !== 'openmetrics' &&
        accept.includes('application/json'));

    if (wantsJson) {
      ctx.json(telemetry.snapshot(), 200);
      return;
    }

    const openMetrics =
      formatParam === 'openmetrics' || accept.includes('application/openmetrics-text');
    const body = telemetry.toPrometheus({ openMetrics, exemplars: openMetrics });
    ctx.set(
      'Content-Type',
      openMetrics
        ? 'application/openmetrics-text; version=1.0.0; charset=utf-8'
        : 'text/plain; version=0.0.4; charset=utf-8',
    );
    ctx.send(body, 200);
  };
}
