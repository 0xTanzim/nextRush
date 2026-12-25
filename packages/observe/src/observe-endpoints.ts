import { NextRushError, toErrorEnvelope } from '@nextrush/errors';
import type { RouteHandler } from '@nextrush/types';
import {
  assertEndpointAuth,
  type CorrelatedLogRecord,
  type EndpointAuthOptions,
  type TelemetryInstance,
} from '@nextrush/telemetry';
import { isEphemeralIsolate } from './observe-lifecycle';
import type {
  ObserveEndpointsOption,
  ObserveHandle,
  ObserveOptions,
} from './observe-handle';

const DEFAULT_LOG_STREAM_MAX_CLIENTS = 4;
const SSE_ENCODER = new TextEncoder();

export interface ObserveEndpointAttachInput {
  readonly endpointsOpt: 'dev' | ObserveEndpointsOption;
  readonly environment: string;
  readonly isProd: boolean;
  readonly serviceName: string;
  readonly sampleRatio: number | undefined;
  readonly opts: ObserveOptions;
  readonly tel: TelemetryInstance;
  readonly internal: {
    recentTracesHandler(authOpts?: EndpointAuthOptions): RouteHandler;
    traceByIdHandler(authOpts?: EndpointAuthOptions): RouteHandler;
    isClsAvailable(): boolean;
    configure(patch: {
      sample?: number;
      slowMs?: number;
      paused?: boolean;
    }): void;
  };
  readonly handle: ObserveHandle;
  readonly obsRec: Record<symbol, unknown>;
  readonly logStreamListeners: Set<(record: CorrelatedLogRecord) => void>;
  readonly getControlRevertTimer: () => ReturnType<typeof setTimeout> | undefined;
  readonly setControlRevertTimer: (timer: ReturnType<typeof setTimeout> | undefined) => void;
}

function extractRequestTarget(ctx: import('@nextrush/types').Context): {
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

function enforceObserveEndpointSecurity(ctx: import('@nextrush/types').Context): boolean {
  ctx.set('X-Content-Type-Options', 'nosniff');

  const secFetchSite = ctx.get('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite !== undefined && secFetchSite !== '' && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    ctx.status = 403;
    ctx.json(
      toErrorEnvelope(
        new NextRushError('Cross-site requests to telemetry endpoints are rejected.', {
          code: 'TELEMETRY_CROSS_ORIGIN_FORBIDDEN',
          status: 403,
          fix: 'Access telemetry endpoints from the same origin or via an authenticated server-side proxy.',
          severity: 'error',
          retryable: false,
        }),
      ),
      403,
    );
    return false;
  }

  const origin = ctx.get('origin')?.trim();
  if (origin !== undefined && origin.length > 0) {
    const { host: expectedHost, protocol: expectedProtocol } = extractRequestTarget(ctx);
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
        toErrorEnvelope(
          new NextRushError('Origin header does not match target host.', {
            code: 'TELEMETRY_CROSS_ORIGIN_FORBIDDEN',
            status: 403,
            fix: 'Send requests from a matching same-origin Origin or omit Origin for non-browser clients.',
            severity: 'error',
            retryable: false,
          }),
        ),
        403,
      );
      return false;
    }
  }

  return true;
}

function sendUnsupportedMediaType(
  ctx: import('@nextrush/types').Context,
  endpoint = 'POST /_nextrush/control',
): void {
  ctx.status = 415;
  ctx.json(
    toErrorEnvelope(
      new NextRushError(`${endpoint} requires Content-Type: application/json.`, {
        code: 'TELEMETRY_UNSUPPORTED_MEDIA_TYPE',
        status: 415,
        fix: 'Set the Content-Type header to application/json and send a JSON object body.',
        severity: 'error',
        retryable: false,
      }),
    ),
    415,
  );
}

function checkJsonPostContentType(
  ctx: import('@nextrush/types').Context,
  endpoint: string,
): boolean {
  const rawContentType = ctx.get('content-type') ?? '';
  const mediaType = rawContentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (mediaType !== '' && mediaType !== 'application/json') {
    sendUnsupportedMediaType(ctx, endpoint);
    return false;
  }
  const contentLengthHeader = ctx.get('content-length')?.trim();
  const hasDeclaredBody =
    (contentLengthHeader !== undefined && contentLengthHeader !== '' && contentLengthHeader !== '0') ||
    (ctx.get('transfer-encoding')?.trim().length ?? 0) > 0;
  if (mediaType === '' && (hasDeclaredBody || ctx.body !== undefined)) {
    sendUnsupportedMediaType(ctx, endpoint);
    return false;
  }
  return true;
}

export function attachObserveEndpoints(input: ObserveEndpointAttachInput): void {
  const {
    endpointsOpt,
    environment,
    isProd,
    serviceName,
    sampleRatio,
    opts,
    tel,
    internal,
    handle,
    obsRec,
    logStreamListeners,
  } = input;
  const getControlRevertTimer = input.getControlRevertTimer;
  const setControlRevertTimer = input.setControlRevertTimer;

  const authOpts: EndpointAuthOptions | undefined =
    endpointsOpt === 'dev' ? { environment } : { environment, ...endpointsOpt };
  const shouldAutoMount =
    endpointsOpt === 'dev'
      ? !isProd
      : !isProd ||
        typeof endpointsOpt.authorize === 'function' ||
        endpointsOpt.allowUnauthenticatedInProduction === true;

  if (shouldAutoMount) {
      let mounted = false;
      (obsRec as unknown as { mountEndpoints?: (app: unknown) => void }).mountEndpoints = (
        rawApp: unknown
      ): void => {
        const app = rawApp as {
          get?: (path: string, handler: RouteHandler) => unknown;
          post?: (path: string, handler: RouteHandler) => unknown;
        };
        if (mounted || typeof app.get !== 'function') return;
        mounted = true;
        const mountMetrics = endpointsOpt === 'dev' || endpointsOpt.metrics !== false;
        const mountTraces = endpointsOpt === 'dev' || endpointsOpt.traces !== false;
        const mountedPaths: string[] = [];

        const checkAuth = async (
          ctx: import('@nextrush/types').Context,
          guard?: (c: import('@nextrush/types').Context) => boolean | Promise<boolean>,
        ): Promise<boolean> => {
          if (!enforceObserveEndpointSecurity(ctx)) return false;
          const fn = guard ?? authOpts.authorize;
          if (fn === undefined) return true;
          const allowed = await fn(ctx);
          if (!allowed) {
            ctx.status = 403;
            ctx.json(
              toErrorEnvelope(
                new NextRushError('Access to telemetry endpoint denied.', {
                  code: 'TELEMETRY_FORBIDDEN',
                  status: 403,
                  fix: 'Provide valid credentials for the configured authorize(ctx) guard.',
                  severity: 'error',
                  retryable: false,
                }),
              ),
              403,
            );
            return false;
          }
          return true;
        };

        if (mountMetrics) {
          const metricsHandler = tel.metricsHandler(authOpts);
          app.get('/_nextrush/metrics', (ctx, next) => {
            if (!enforceObserveEndpointSecurity(ctx)) return;
            return metricsHandler(ctx, next);
          });
          mountedPaths.push('/_nextrush/metrics');
        }
        if (mountTraces) {
          app.get('/_nextrush/traces/stream', tel.traceStreamHandler(authOpts));
          app.get('/_nextrush/traces/recent', internal.recentTracesHandler(authOpts));
          app.get('/_nextrush/traces/:traceId', internal.traceByIdHandler(authOpts));
          mountedPaths.push('/_nextrush/traces/stream', '/_nextrush/traces/recent', '/_nextrush/traces/:traceId');
        }

        assertEndpointAuth('/_nextrush/capabilities', authOpts);
        assertEndpointAuth('/_nextrush/agent-report', authOpts);
        assertEndpointAuth('/_nextrush/logs/stream', authOpts);

        mountedPaths.push(
          '/_nextrush/capabilities',
          '/_nextrush/agent-report',
          '/_nextrush/logs/stream',
        );

        app.get('/_nextrush/capabilities', async (ctx) => {
          if (!(await checkAuth(ctx))) return;
          ctx.json(
            {
              schema: 'nextrush.capabilities.v1',
              service: serviceName,
              environment,
              ephemeralRuntime: isEphemeralIsolate(),
              clsAvailable: internal.isClsAvailable(),
              endpoints: mountedPaths,
            },
            200,
          );
        });

        app.get('/_nextrush/agent-report', async (ctx) => {
          if (!(await checkAuth(ctx))) return;
          const maxBytesRaw = ctx.query.maxBytes;
          const topRoutesRaw = ctx.query.topRoutes;
          const includeSpansRaw = ctx.query.includeSpans;
          const maxBytes = typeof maxBytesRaw === 'string' ? Number.parseInt(maxBytesRaw, 10) : undefined;
          const topRoutes = typeof topRoutesRaw === 'string' ? Number.parseInt(topRoutesRaw, 10) : undefined;
          const includeSpans = includeSpansRaw === 'false' ? false : true;
          const report = handle.toAgentReport({
            ...(maxBytes !== undefined && Number.isFinite(maxBytes) ? { maxBytes } : {}),
            ...(topRoutes !== undefined && Number.isFinite(topRoutes) ? { topRoutes } : {}),
            includeSpans,
          });
          ctx.json(report, 200);
        });

        app.get('/_nextrush/logs/stream', async (ctx) => {
          if (!(await checkAuth(ctx))) return;
          if (logStreamListeners.size >= DEFAULT_LOG_STREAM_MAX_CLIENTS) {
            ctx.status = 503;
            ctx.set('Retry-After', '1');
            ctx.json(
              toErrorEnvelope(
                new NextRushError('Too many log stream clients are connected.', {
                  code: 'TELEMETRY_LOG_STREAM_LIMIT',
                  status: 503,
                  expose: true,
                  fix: 'Retry after the indicated delay or close an existing log stream.',
                  severity: 'error',
                  retryable: true,
                  details: { maxClients: DEFAULT_LOG_STREAM_MAX_CLIENTS },
                }),
              ),
              503,
            );
            return;
          }
          let listener: ((record: CorrelatedLogRecord) => void) | undefined;
          const removeListener = (): void => {
            if (listener === undefined) return;
            logStreamListeners.delete(listener);
            listener = undefined;
          };
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              const enqueue = (chunk: Uint8Array): boolean => {
                if ((controller.desiredSize ?? 1) <= 0) {
                  removeListener();
                  try {
                    controller.close();
                  } catch {
                    return false;
                  }
                  return false;
                }
                try {
                  controller.enqueue(chunk);
                  return true;
                } catch {
                  removeListener();
                  return false;
                }
              };
              listener = (record: CorrelatedLogRecord): void => {
                let chunk: Uint8Array;
                try {
                  chunk = SSE_ENCODER.encode(`data: ${JSON.stringify(record)}\n\n`);
                } catch {
                  removeListener();
                  try {
                    controller.error();
                  } catch {
                    return;
                  }
                  return;
                }
                enqueue(chunk);
              };
              logStreamListeners.add(listener);
              enqueue(SSE_ENCODER.encode(': connected\n\n'));
            },
            cancel() {
              removeListener();
            },
          });
          ctx.set('Content-Type', 'text/event-stream; charset=utf-8');
          ctx.set('Cache-Control', 'no-cache');
          ctx.set('X-Content-Type-Options', 'nosniff');
          await ctx.sendStream(stream);
        });

        if (typeof app.post === 'function') {
          const controlGuard =
            typeof endpointsOpt === 'object' ? endpointsOpt.authorizeControl ?? authOpts.authorize : authOpts.authorize;
          assertEndpointAuth('/_nextrush/control', {
            environment,
            authorize: controlGuard,
            allowUnauthenticatedInProduction:
              typeof endpointsOpt === 'object' ? endpointsOpt.allowUnauthenticatedInProduction : undefined,
          });
          mountedPaths.push('/_nextrush/control');
          app.post('/_nextrush/control', async (ctx) => {
            if (!(await checkAuth(ctx, controlGuard))) return;
            if (isEphemeralIsolate()) {
              ctx.status = 409;
              ctx.json(
                toErrorEnvelope(
                  new NextRushError(
                    'Runtime telemetry control overrides are not supported on ephemeral Edge/Serverless isolates.',
                    {
                      code: 'EPHEMERAL_RUNTIME_UNSUPPORTED',
                      status: 409,
                      fix: 'Update sampling/telemetry configuration via environment variables or deployment config.',
                      severity: 'error',
                      retryable: false,
                    },
                  ),
                ),
                409,
              );
              return;
            }
            const rawContentType = ctx.get('content-type') ?? '';
            const mediaType = rawContentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
            if (mediaType !== '' && mediaType !== 'application/json') {
              sendUnsupportedMediaType(ctx);
              return;
            }
            const contentLengthHeader = ctx.get('content-length')?.trim();
            const hasDeclaredBody =
              (contentLengthHeader !== undefined && contentLengthHeader !== '' && contentLengthHeader !== '0') ||
              (ctx.get('transfer-encoding')?.trim().length ?? 0) > 0;
            if (mediaType === '' && (hasDeclaredBody || ctx.body !== undefined)) {
              sendUnsupportedMediaType(ctx);
              return;
            }
            let rawBody: unknown = ctx.body;
            if (rawBody === undefined && typeof ctx.readBody === 'function') {
              try {
                rawBody = await ctx.readBody();
              } catch {
                rawBody = undefined;
              }
            }
            if (rawBody === undefined && typeof ctx.bodySource.json === 'function') {
              try {
                rawBody = await ctx.bodySource.json();
              } catch {
                rawBody = undefined;
              }
            }
            if (mediaType === '' && rawBody !== undefined && !(typeof rawBody === 'string' && rawBody.trim().length === 0)) {
              sendUnsupportedMediaType(ctx);
              return;
            }
            let bodyObj: Record<string, unknown> | undefined;
            if (Array.isArray(rawBody)) {
              bodyObj = undefined;
            } else if (typeof rawBody === 'object' && rawBody !== null) {
              bodyObj = rawBody as Record<string, unknown>;
            } else if (typeof rawBody === 'string') {
              const trimmed = rawBody.trim();
              if (trimmed.length === 0) {
                bodyObj = undefined;
              } else {
                try {
                  const parsed: unknown = JSON.parse(trimmed);
                  if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
                    bodyObj = parsed as Record<string, unknown>;
                  }
                } catch {
                  bodyObj = undefined;
                }
              }
            }
            if (bodyObj === undefined) {
              ctx.status = 400;
              ctx.json(
                toErrorEnvelope(
                  new NextRushError('Invalid JSON body for /_nextrush/control.', {
                    code: 'TELEMETRY_INVALID_CONFIG',
                    status: 400,
                    fix: 'Send a JSON object with { sample?, slowMs?, paused?, ttlMs? }.',
                    severity: 'error',
                    retryable: false,
                  }),
                ),
                400,
              );
              return;
            }
            const nextSample = typeof bodyObj.sample === 'number' ? bodyObj.sample : undefined;
            if (nextSample !== undefined && (!Number.isFinite(nextSample) || nextSample < 0 || nextSample > 1)) {
              ctx.status = 400;
              ctx.json(
                toErrorEnvelope(
                  new NextRushError('Invalid sample ratio in /_nextrush/control.', {
                    code: 'TELEMETRY_INVALID_CONFIG',
                    status: 400,
                    fix: 'Provide sample as a number in [0, 1].',
                    severity: 'error',
                    retryable: false,
                  }),
                ),
                400,
              );
              return;
            }
            const nextSlowMs = typeof bodyObj.slowMs === 'number' ? bodyObj.slowMs : undefined;
            if (nextSlowMs !== undefined && (!Number.isFinite(nextSlowMs) || nextSlowMs < 0)) {
              ctx.status = 400;
              ctx.json(
                toErrorEnvelope(
                  new NextRushError('Invalid slowMs threshold in /_nextrush/control.', {
                    code: 'TELEMETRY_INVALID_CONFIG',
                    status: 400,
                    fix: 'Provide slowMs as a finite non-negative number.',
                    severity: 'error',
                    retryable: false,
                  }),
                ),
                400,
              );
              return;
            }
            const nextPaused = typeof bodyObj.paused === 'boolean' ? bodyObj.paused : undefined;
            const rawTtl = typeof bodyObj.ttlMs === 'number' && Number.isFinite(bodyObj.ttlMs) ? bodyObj.ttlMs : 60_000;
            const ttlMs = Math.max(1_000, Math.min(300_000, Math.floor(rawTtl)));

            const revertSample =
              sampleRatio ?? opts.advanced?.sampling?.ratio ?? (isProd ? 0.05 : 1);
            const revertSlowMs =
              opts.slowMs ?? opts.advanced?.sampling?.slowRequestThresholdMs ?? 500;

            internal.configure({
              ...(nextSample !== undefined ? { sample: nextSample } : {}),
              ...(nextSlowMs !== undefined ? { slowMs: nextSlowMs } : {}),
              ...(nextPaused !== undefined ? { paused: nextPaused } : {}),
            });
            const prevTimer = getControlRevertTimer();
            if (prevTimer !== undefined) {
              clearTimeout(prevTimer);
            }
            const nextTimer = setTimeout(() => {
              setControlRevertTimer(undefined);
              internal.configure({
                sample: revertSample,
                slowMs: revertSlowMs,
                paused: false,
              });
            }, ttlMs);
            setControlRevertTimer(nextTimer);
            if (typeof nextTimer === 'object' && typeof (nextTimer as { unref?: () => void }).unref === 'function') {
              (nextTimer as { unref: () => void }).unref();
            }
            handle.emitLog('WARN', 'nextrush.control.applied', {
              'nextrush.control.ttl_ms': ttlMs,
              ...(nextSample !== undefined ? { 'nextrush.control.sample': nextSample } : {}),
              ...(nextPaused !== undefined ? { 'nextrush.control.paused': nextPaused } : {}),
            });
            ctx.json({ applied: true, expiresInMs: ttlMs }, 200);
          });
        }

        if (typeof opts.profiler?.handler === 'function') {
          const profilerAuthOpts =
            isProd && typeof authOpts.authorize === 'function'
              ? { ...authOpts, environment, allowInProduction: true }
              : authOpts;
          const profileHandler = opts.profiler.handler(profilerAuthOpts);
          app.get('/_nextrush/profile', (ctx) => {
            if (!enforceObserveEndpointSecurity(ctx)) return;
            ctx.set('Allow', 'POST');
            ctx.status = 405;
            ctx.json(
              toErrorEnvelope(
                new NextRushError('GET /_nextrush/profile is not allowed; profiling requires POST.', {
                  code: 'TELEMETRY_METHOD_NOT_ALLOWED',
                  status: 405,
                  fix: 'Send POST /_nextrush/profile with an optional JSON body.',
                  severity: 'error',
                  retryable: false,
                }),
              ),
              405,
            );
          });
          if (typeof app.post === 'function') {
            app.post('/_nextrush/profile', async (ctx, next) => {
              if (!enforceObserveEndpointSecurity(ctx)) return;
              if (!checkJsonPostContentType(ctx, 'POST /_nextrush/profile')) return;
              const rawContentType = ctx.get('content-type') ?? '';
              const mediaType = rawContentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
              if (mediaType === '') {
                let rawBody: unknown = ctx.body;
                if (rawBody === undefined && typeof ctx.readBody === 'function') {
                  try {
                    rawBody = await ctx.readBody();
                  } catch {
                    sendUnsupportedMediaType(ctx, 'POST /_nextrush/profile');
                    return;
                  }
                }
                if (rawBody === undefined && typeof ctx.bodySource.text === 'function') {
                  try {
                    rawBody = await ctx.bodySource.text();
                  } catch {
                    rawBody = undefined;
                  }
                }
                if (
                  rawBody !== undefined &&
                  !(typeof rawBody === 'string' && rawBody.trim().length === 0)
                ) {
                  sendUnsupportedMediaType(ctx, 'POST /_nextrush/profile');
                  return;
                }
              }
              return profileHandler(ctx, next);
            });
            mountedPaths.push('/_nextrush/profile');
          }
        }
      };
  }
}
