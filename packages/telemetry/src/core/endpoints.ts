import type { Context, Middleware, RouteHandler } from '@nextrush/types';

import { TelemetryConfigError, isProductionEnvironment } from './errors';
import {
  MIDDLEWARE_NAME_KEY,
  TELEMETRY_CARRIER_KEY,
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
  const rec = ctx as unknown as Record<symbol, { token?: { traceCtx?: TraceContext } } | undefined>;
  const carrier = rec[TELEMETRY_CARRIER_KEY];
  const tc = carrier?.token?.traceCtx;
  if (tc !== undefined) {
    const lazy = tc as unknown as { readonly materialize?: () => TraceContext };
    if (typeof lazy.materialize === 'function') {
      const materialized = lazy.materialize();
      if (carrier?.token !== undefined) {
        carrier.token.traceCtx = materialized;
      }
      return materialized;
    }
  }
  return tc;
}

export function setTraceContext(ctx: Context, traceCtx: TraceContext): void {
  const rec = ctx as unknown as Record<symbol, { token?: { traceCtx?: TraceContext } } | undefined>;
  const existing = rec[TELEMETRY_CARRIER_KEY];
  if (existing !== undefined && typeof existing === 'object') {
    if (existing.token !== undefined && typeof existing.token === 'object') {
      existing.token.traceCtx = traceCtx;
      return;
    }
    existing.token = { traceCtx };
    return;
  }
  rec[TELEMETRY_CARRIER_KEY] = { token: { traceCtx } };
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
  const sampled = traceCtx?.sampled ?? false;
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

function isPrivateOrMetadataHost(rawHost: string | undefined): boolean {
  if (!rawHost) return false;
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1).toLowerCase() : rawHost.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' || host === '::1' || host === '::') {
    return true;
  }
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('::ffff:127.') || host.startsWith('::ffff:169.254.') || host.startsWith('::ffff:10.') || host.startsWith('::ffff:192.168.')) {
    return true;
  }
  const parts = host.split('.');
  if (parts.length === 4) {
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    const c = Number(parts[2]);
    const d = Number(parts[3]);
    if (
      Number.isInteger(a) && a >= 0 && a <= 255 &&
      Number.isInteger(b) && b >= 0 && b <= 255 &&
      Number.isInteger(c) && c >= 0 && c <= 255 &&
      Number.isInteger(d) && d >= 0 && d <= 255
    ) {
      if (a === 127 || a === 10 || a === 0) return true;
      if (a === 169 && b === 254) return true;
      if (a === 192 && b === 168) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
    }
  }
  return false;
}

function mergeRequestHeaders(input: RequestInfo | URL, init?: RequestInit): Headers {
  const merged = new Headers(typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined);
  if (init?.headers !== undefined) {
    new Headers(init.headers).forEach((v, k) => {
      merged.set(k, v);
    });
  }
  return merged;
}

function parseFetchTarget(rawUrl: string): {
  readonly redactedUrl: string;
  readonly hostname?: string;
  readonly port?: number;
} {
  let cut = rawUrl.length;
  const qIdx = rawUrl.indexOf('?');
  if (qIdx !== -1 && qIdx < cut) cut = qIdx;
  const hIdx = rawUrl.indexOf('#');
  if (hIdx !== -1 && hIdx < cut) cut = hIdx;
  const redactedUrl = cut === rawUrl.length ? rawUrl : rawUrl.slice(0, cut);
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
  defaultOptions: TracedFetchOptions & { readonly allowPrivateTargets?: boolean } = {},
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

  const allowPrivate = defaultOptions.allowPrivateTargets === true;

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const ctx = defaultOptions.ctx;
    const tel = defaultOptions.telemetry;
    const targetUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = parseFetchTarget(targetUrl);

    if (!allowPrivate && isPrivateOrMetadataHost(parsed.hostname)) {
      throw new TelemetryConfigError(
        'TELEMETRY_INVALID_CONFIG',
        `SSRF guard blocked private/metadata fetch target "${parsed.hostname ?? ''}".`,
        'Pass { allowPrivateTargets: true } to createTracedFetch() only for trusted internal/loopback calls.',
      );
    }

    if (tel) {
      const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : undefined) ?? 'GET').toUpperCase();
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
          const maybeSpan = span as Partial<typeof span> | undefined;
          const parentCtx = getTraceContext(ctx);
          const mergedHeaders = mergeRequestHeaders(input, init);
          const activeTraceId = maybeSpan?.traceId ?? parentCtx?.traceId ?? generateTraceId();
          const activeSpanId = maybeSpan?.spanId ?? parentCtx?.spanId ?? generateSpanId();
          const activeSampled = parentCtx?.sampled ?? (maybeSpan as { readonly sampled?: boolean } | undefined)?.sampled ?? true;
          mergedHeaders.set('traceparent', formatTraceparent(activeTraceId, activeSpanId, activeSampled));
          if (parentCtx?.traceState) {
            mergedHeaders.set('tracestate', parentCtx.traceState);
          }
          if (parentCtx?.baggage) {
            const serialized = serializeBaggage(parentCtx.baggage);
            if (serialized !== undefined) {
              mergedHeaders.set('baggage', serialized);
            }
          }
          const res = await fetchFn(input, { ...init, redirect: init?.redirect ?? 'manual', headers: mergedHeaders });
          maybeSpan?.setAttribute?.('http.response.status_code', res.status);
          if (res.status >= 400) {
            maybeSpan?.setAttribute?.('error.type', String(res.status));
            maybeSpan?.setStatus?.(res.status, true);
          } else {
            maybeSpan?.setStatus?.(res.status, false);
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

    if (getTraceContext(ctx) === undefined) {
      return fetchFn(input, { ...init, redirect: init?.redirect ?? 'manual', headers: mergeRequestHeaders(input, init) });
    }
    const mergedHeaders = mergeRequestHeaders(input, init);
    injectTraceHeaders(mergedHeaders, ctx);
    return fetchFn(input, { ...init, redirect: init?.redirect ?? 'manual', headers: mergedHeaders });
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
