import type { Context, RouteHandler } from '@nextrush/types';

import { assertEndpointAuth } from './endpoints';
import { TelemetryEndpointError } from './errors';
import type { Redactor } from './redactor';
import type { EndpointAuthOptions, SpanExportRecord, TraceTimelineFrame } from './types';

export const DEFAULT_TRACE_STREAM_MAX_CLIENTS = 4;
export const DEFAULT_TRACE_STREAM_RING_SIZE = 64;
export const DEFAULT_REPLAY_BUFFER_SIZE = 50;

export interface TraceStreamOptions {
  readonly enabled?: boolean;
  readonly maxClients?: number;
  readonly ringSize?: number;
  readonly replayBufferSize?: number;
  readonly redactor?: Redactor;
}

export interface TraceStreamHub {
  readonly clientCount: number;
  readonly bufferedCount: number;
  push(span: SpanExportRecord, alreadyRedacted?: boolean, localTraceKey?: string): void;
  recent(): readonly SpanExportRecord[];
  getRecentTraces(limit?: number): readonly TraceTimelineFrame[];
  getTraceById(traceId: string, localTraceKey?: string): TraceTimelineFrame | undefined;
  handler(authOptions?: EndpointAuthOptions): RouteHandler;
  recentTracesHandler(authOptions?: EndpointAuthOptions): RouteHandler;
  traceByIdHandler(authOptions?: EndpointAuthOptions): RouteHandler;
  closeAll(): void;
}

interface TraceStreamClient {
  readonly controller: ReadableStreamDefaultController<Uint8Array>;
  closed: boolean;
}

interface TraceMapEntry {
  readonly traceId: string;
  readonly startedAtMs: number;
  rootSpanName?: string;
  statusCode?: number;
  durationMs?: number;
  readonly spans: SpanExportRecord[];
}

function sendAxError(
  ctx: Context,
  status: number,
  code: string,
  error: string,
  message: string,
  fix: string,
  retryable = false,
  extra?: Record<string, unknown>,
): void {
  ctx.status = status;
  ctx.json(
    new TelemetryEndpointError(status, code, error, message, { fix, retryable, extra }).toJSON(),
    status,
  );
}

function extractTraceRequestTarget(ctx: Context): {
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

function enforceTraceEndpointSecurity(ctx: Context): boolean {
  ctx.set('X-Content-Type-Options', 'nosniff');

  const secFetchSite = ctx.get('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite !== undefined && secFetchSite !== '' && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    sendAxError(
      ctx,
      403,
      'TELEMETRY_CROSS_ORIGIN_FORBIDDEN',
      'Forbidden',
      'Cross-site requests to trace endpoints are rejected.',
      'Access trace endpoints from the same origin or via an authenticated server-side proxy.',
    );
    return false;
  }

  const origin = ctx.get('origin')?.trim();
  if (origin !== undefined && origin.length > 0) {
    const { host: expectedHost, protocol: expectedProtocol } = extractTraceRequestTarget(ctx);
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
      sendAxError(
        ctx,
        403,
        'TELEMETRY_CROSS_ORIGIN_FORBIDDEN',
        'Forbidden',
        'Origin header does not match target host.',
        'Send requests from a matching same-origin Origin or omit Origin for non-browser clients.',
      );
      return false;
    }
  }

  return true;
}

export function createTraceStreamHub(options: TraceStreamOptions = {}): TraceStreamHub {
  const enabled = options.enabled !== false;
  const maxClients = Math.max(1, Math.floor(options.maxClients ?? DEFAULT_TRACE_STREAM_MAX_CLIENTS));
  const ringSize =
    options.ringSize !== undefined
      ? Math.max(0, Math.floor(options.ringSize))
      : DEFAULT_TRACE_STREAM_RING_SIZE;
  const replayBufferSize =
    options.replayBufferSize !== undefined
      ? Math.max(0, Math.floor(options.replayBufferSize))
      : DEFAULT_REPLAY_BUFFER_SIZE;
  const redactor = options.redactor;
  const encoder = new TextEncoder();

  const ringBuf: (SpanExportRecord | undefined)[] =
    ringSize > 0 ? new Array<SpanExportRecord | undefined>(ringSize) : [];
  let ringHead = 0;
  let ringCount = 0;

  const traceMap = new Map<string, TraceMapEntry>();
  const clients = new Set<TraceStreamClient>();

  const pushToRing = (span: SpanExportRecord): void => {
    if (ringSize === 0) return;
    if (ringCount < ringSize) {
      ringBuf[(ringHead + ringCount) % ringSize] = span;
      ringCount++;
    } else {
      ringBuf[ringHead] = span;
      ringHead = (ringHead + 1) % ringSize;
    }
  };

  const readRing = (limit: number): SpanExportRecord[] => {
    if (ringCount === 0 || limit <= 0) return [];
    const count = Math.min(limit, ringCount);
    const startOffset = ringCount - count;
    const out = new Array<SpanExportRecord>(count);
    for (let i = 0; i < count; i++) {
      out[i] = ringBuf[(ringHead + startOffset + i) % ringSize]!;
    }
    return out;
  };

  const sanitizeSpan = (span: SpanExportRecord): SpanExportRecord => {
    if (!redactor || !span.attributes) return span;
    const redactedAttrs = redactor.redactAttributes(span.attributes);
    return {
      ...span,
      attributes: redactedAttrs,
    };
  };

  const formatSseFrame = (span: SpanExportRecord): Uint8Array | undefined => {
    try {
      return encoder.encode(`data: ${JSON.stringify(span)}\n\n`);
    } catch {
      return undefined;
    }
  };

  const removeClient = (client: TraceStreamClient): void => {
    if (client.closed) return;
    client.closed = true;
    clients.delete(client);
    try {
      client.controller.close();
    } catch {
      void 0;
    }
  };

  return {
    get clientCount(): number {
      return clients.size;
    },

    get bufferedCount(): number {
      return ringCount;
    },

    push(span: SpanExportRecord, alreadyRedacted = false, localTraceKey?: string): void {
      if (!enabled) return;
      if (clients.size === 0 && ringSize === 0 && replayBufferSize === 0) return;

      const safeSpan = alreadyRedacted ? span : sanitizeSpan(span);
      if (ringSize > 0) {
        pushToRing(safeSpan);
      }

      if (replayBufferSize > 0) {
        const mapKey = localTraceKey ?? safeSpan.traceId;
        let entry = traceMap.get(mapKey);
        if (entry === undefined) {
          if (traceMap.size >= replayBufferSize) {
            const oldest = traceMap.keys().next().value;
            if (oldest !== undefined) traceMap.delete(oldest);
          }
          entry = {
            traceId: safeSpan.traceId,
            startedAtMs: safeSpan.startTimeMs,
            spans: [],
          };
          traceMap.set(mapKey, entry);
        }
        if (entry.spans.length < 256) {
          entry.spans.push(safeSpan);
        }
        if (safeSpan.kind === 'SERVER' && safeSpan.parentSpanId === undefined) {
          entry.rootSpanName = safeSpan.name;
          entry.statusCode = safeSpan.statusCode;
          entry.durationMs = safeSpan.durationMs;
        }
      }

      if (clients.size === 0) return;
      const frame = formatSseFrame(safeSpan);
      if (frame === undefined) return;
      for (const client of clients) {
        if (client.closed) {
          clients.delete(client);
          continue;
        }
        const desired = client.controller.desiredSize;
        if (desired !== null && desired <= 0) {
          continue;
        }
        try {
          client.controller.enqueue(frame);
        } catch {
          removeClient(client);
        }
      }
    },

    recent(): readonly SpanExportRecord[] {
      return readRing(ringCount);
    },

    getRecentTraces(limit = replayBufferSize): readonly TraceTimelineFrame[] {
      if (replayBufferSize === 0 || traceMap.size === 0) return [];
      const capped = Math.max(0, Math.min(Math.floor(limit), traceMap.size));
      const skip = traceMap.size - capped;
      const out: TraceTimelineFrame[] = [];
      let idx = 0;
      for (const entry of traceMap.values()) {
        if (idx++ < skip) continue;
        out.push({
          traceId: entry.traceId,
          startedAtMs: entry.startedAtMs,
          ...(entry.rootSpanName !== undefined ? { rootSpanName: entry.rootSpanName } : {}),
          ...(entry.statusCode !== undefined ? { statusCode: entry.statusCode } : {}),
          ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
          spans: [...entry.spans],
        });
      }
      return out;
    },

    getTraceById(traceId: string, localTraceKey?: string): TraceTimelineFrame | undefined {
      const entry = traceMap.get(localTraceKey ?? traceId);
      if (!entry) return undefined;
      return {
        traceId: entry.traceId,
        startedAtMs: entry.startedAtMs,
        ...(entry.rootSpanName !== undefined ? { rootSpanName: entry.rootSpanName } : {}),
        ...(entry.statusCode !== undefined ? { statusCode: entry.statusCode } : {}),
        ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
        spans: [...entry.spans],
      };
    },

    handler(authOptions: EndpointAuthOptions = {}): RouteHandler {
      assertEndpointAuth('/_nextrush/traces/stream', authOptions);

      return async (ctx: Context): Promise<void> => {
        if (!enforceTraceEndpointSecurity(ctx)) return;

        if (authOptions.authorize) {
          const allowed = await authOptions.authorize(ctx);
          if (!allowed) {
            sendAxError(
              ctx,
              403,
              'FORBIDDEN',
              'Forbidden',
              'Authorization denied for this trace endpoint.',
              'Provide valid credentials accepted by the endpoint authorize(ctx) guard.',
            );
            return;
          }
        }

        if (clients.size >= maxClients) {
          sendAxError(
            ctx,
            429,
            'TELEMETRY_TRACE_STREAM_LIMIT',
            'Too Many Trace Stream Clients',
            `Trace stream client limit (${String(maxClients)}) reached.`,
            'Close an existing trace stream connection or increase maxClients.',
            true,
            { maxClients },
          );
          return;
        }

        const replayParam = ctx.query.replay;
        const replayRaw = Array.isArray(replayParam) ? replayParam[0] : replayParam;
        const replayCount =
          replayRaw !== undefined ? Math.max(0, Math.min(ringCount, Number.parseInt(replayRaw, 10) || 0)) : ringCount;
        const initialSpans = readRing(replayCount);

        let activeClient: TraceStreamClient | undefined;
        let abortSignalRef: AbortSignal | undefined;
        let onAbortRef: (() => void) | undefined;
        const cleanupClient = (client: TraceStreamClient): void => {
          if (abortSignalRef !== undefined && onAbortRef !== undefined) {
            abortSignalRef.removeEventListener('abort', onAbortRef);
            abortSignalRef = undefined;
            onAbortRef = undefined;
          }
          removeClient(client);
        };
        const stream = new ReadableStream<Uint8Array>(
          {
            start(controller) {
              const client: TraceStreamClient = { controller, closed: false };
              activeClient = client;
              clients.add(client);

              for (const buffered of initialSpans) {
                try {
                  const frame = formatSseFrame(buffered);
                  if (frame !== undefined) controller.enqueue(frame);
                } catch {
                  cleanupClient(client);
                  return;
                }
              }

              const sig = ctx.signal;
              if (sig.aborted) {
                cleanupClient(client);
              } else {
                abortSignalRef = sig;
                onAbortRef = (): void => {
                  cleanupClient(client);
                };
                sig.addEventListener('abort', onAbortRef, { once: true });
              }
            },
            cancel() {
              if (activeClient) {
                cleanupClient(activeClient);
              }
            },
          },
          { highWaterMark: Math.max(32, ringSize) },
        );

        ctx.status = 200;
        ctx.set('Content-Type', 'text/event-stream; charset=utf-8');
        ctx.set('Cache-Control', 'no-cache, no-transform');
        await ctx.sendStream(stream);
      };
    },

    recentTracesHandler(authOptions: EndpointAuthOptions = {}): RouteHandler {
      assertEndpointAuth('/_nextrush/traces/recent', authOptions);
      return async (ctx: Context): Promise<void> => {
        if (!enforceTraceEndpointSecurity(ctx)) return;

        if (authOptions.authorize) {
          const allowed = await authOptions.authorize(ctx);
          if (!allowed) {
            sendAxError(
              ctx,
              403,
              'FORBIDDEN',
              'Forbidden',
              'Authorization denied for this trace endpoint.',
              'Provide valid credentials accepted by the endpoint authorize(ctx) guard.',
            );
            return;
          }
        }
        const limitRaw = Array.isArray(ctx.query.limit) ? ctx.query.limit[0] : ctx.query.limit;
        const parsedLimit = limitRaw !== undefined ? Number.parseInt(limitRaw, 10) : Number.NaN;
        const limit = Number.isFinite(parsedLimit) && parsedLimit >= 0 ? parsedLimit : replayBufferSize;
        ctx.json({ traces: this.getRecentTraces(limit) }, 200);
      };
    },

    traceByIdHandler(authOptions: EndpointAuthOptions = {}): RouteHandler {
      assertEndpointAuth('/_nextrush/traces/:traceId', authOptions);
      return async (ctx: Context): Promise<void> => {
        if (!enforceTraceEndpointSecurity(ctx)) return;

        if (authOptions.authorize) {
          const allowed = await authOptions.authorize(ctx);
          if (!allowed) {
            sendAxError(
              ctx,
              403,
              'FORBIDDEN',
              'Forbidden',
              'Authorization denied for this trace endpoint.',
              'Provide valid credentials accepted by the endpoint authorize(ctx) guard.',
            );
            return;
          }
        }
        const traceId = ctx.params.traceId ?? '';
        const found = this.getTraceById(traceId);
        if (!found) {
          sendAxError(
            ctx,
            404,
            'TELEMETRY_TRACE_NOT_FOUND',
            'Trace not found',
            `Trace "${traceId}" was not found in the replay buffer.`,
            'Verify the traceId or increase replayBufferSize if the trace was evicted.',
            false,
            { traceId },
          );
          return;
        }
        ctx.json(found, 200);
      };
    },

    closeAll(): void {
      for (const client of clients) {
        removeClient(client);
      }
    },
  };
}
