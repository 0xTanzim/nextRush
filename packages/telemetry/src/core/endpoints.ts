import type { Context, Middleware, RouteHandler } from '@nextrush/types';

import { TelemetryConfigError, TelemetryEndpointError, isProductionEnvironment } from './errors';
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

import { isPrivateOrMetadataHost } from '@nextrush/http-codec/net';
import { scrubUrlCredentials } from './redactor';

function mergeRequestHeaders(input: RequestInfo | URL, init?: RequestInit): Headers {
  const merged = new Headers(typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined);
  const extra = init?.headers;
  if (extra !== undefined) {
    if (extra instanceof Headers) {
      for (const [k, v] of extra) merged.set(k, v);
    } else if (Array.isArray(extra)) {
      for (const pair of extra) {
        merged.set(pair[0], pair[1]);
      }
    } else {
      for (const key of Object.keys(extra)) {
        const val = (extra as Record<string, string | undefined>)[key];
        if (val !== undefined) merged.set(key, val);
      }
    }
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
  const withoutQuery = cut === rawUrl.length ? rawUrl : rawUrl.slice(0, cut);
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
      redactedUrl: scrubUrlCredentials(`${parsed.origin}${parsed.pathname}`),
      hostname: parsed.hostname || undefined,
      port: port !== undefined && Number.isFinite(port) ? port : undefined,
    };
  } catch {
    const stripped = withoutQuery.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1');
    return { redactedUrl: scrubUrlCredentials(stripped) };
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

function extractEndpointRequestTarget(ctx: Context): {
  readonly host?: string;
  readonly protocol?: string;
} {
  const hostHeader = ctx.get('host')?.trim();
  const rawReqUrl = (ctx.raw as { readonly req?: { readonly url?: string } } | undefined)?.req?.url;
  const candidateUrl =
    typeof rawReqUrl === 'string' && (rawReqUrl.startsWith('http://') || rawReqUrl.startsWith('https://'))
      ? rawReqUrl
      : typeof ctx.url === 'string' && (ctx.url.startsWith('http://') || ctx.url.startsWith('https://'))
        ? ctx.url
        : undefined;
  let urlHost: string | undefined;
  let urlProtocol: string | undefined;
  if (candidateUrl !== undefined) {
    try {
      const parsed = new URL(candidateUrl);
      urlHost = parsed.host;
      urlProtocol = parsed.protocol;
    } catch {
      urlHost = undefined;
      urlProtocol = undefined;
    }
  }
  const host = hostHeader !== undefined && hostHeader.length > 0 ? hostHeader : urlHost;
  const ctxProto = (ctx as { readonly protocol?: string }).protocol;
  const socketEncrypted = (
    ctx.raw as { readonly req?: { readonly socket?: { readonly encrypted?: boolean } } } | undefined
  )?.req?.socket?.encrypted;
  const protocol =
    urlProtocol ??
    (ctxProto === 'http' || ctxProto === 'https'
      ? `${ctxProto}:`
      : socketEncrypted === true
        ? 'https:'
        : socketEncrypted === false
          ? 'http:'
          : undefined);
  return { host, protocol };
}

export function enforceEndpointOriginSecurity(
  ctx: Context,
  surfaceLabel: 'telemetry' | 'trace' = 'telemetry',
): boolean {
  ctx.set('X-Content-Type-Options', 'nosniff');

  const secFetchSite = ctx.get('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite !== undefined && secFetchSite !== '' && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    ctx.status = 403;
    ctx.json(
      new TelemetryEndpointError(
        403,
        'TELEMETRY_CROSS_ORIGIN_FORBIDDEN',
        'Forbidden',
        `Cross-site requests to ${surfaceLabel} endpoints are rejected.`,
        {
          fix: `Access ${surfaceLabel} endpoints from the same origin or via an authenticated server-side proxy.`,
          retryable: false,
        },
      ).toJSON(),
      403,
    );
    return false;
  }

  const origin = ctx.get('origin')?.trim();
  if (origin !== undefined && origin.length > 0) {
    const { host: expectedHost, protocol: expectedProtocol } = extractEndpointRequestTarget(ctx);
    let parsedOrigin: URL | undefined;
    try {
      const candidate = new URL(origin);
      if (
        (candidate.protocol === 'http:' || candidate.protocol === 'https:') &&
        candidate.origin === origin
      ) {
        parsedOrigin = candidate;
      }
    } catch {
      parsedOrigin = undefined;
    }
    const hostMismatch =
      expectedHost === undefined ||
      expectedHost.length === 0 ||
      parsedOrigin === undefined ||
      parsedOrigin.host.toLowerCase() !== expectedHost.toLowerCase();
    const protocolMismatch =
      parsedOrigin !== undefined &&
      expectedProtocol !== undefined &&
      parsedOrigin.protocol !== expectedProtocol;
    if (hostMismatch || protocolMismatch) {
      ctx.status = 403;
      ctx.json(
        new TelemetryEndpointError(
          403,
          'TELEMETRY_CROSS_ORIGIN_FORBIDDEN',
          'Forbidden',
          'Origin header does not match target host.',
          {
            fix: 'Send requests from a matching same-origin Origin or omit Origin for non-browser clients.',
            retryable: false,
          },
        ).toJSON(),
        403,
      );
      return false;
    }
  }

  return true;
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
    if (!enforceEndpointOriginSecurity(ctx, 'telemetry')) return;
    if (options.authorize) {
      const allowed = await options.authorize(ctx);
      if (!allowed) {
        ctx.status = 403;
        ctx.json(new TelemetryEndpointError(403, 'FORBIDDEN', 'ForbiddenError', 'Forbidden').toJSON(), 403);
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
