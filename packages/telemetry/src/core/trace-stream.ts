import type { Context, RouteHandler } from '@nextrush/types';

import { assertEndpointAuth } from './endpoints';
import type { Redactor } from './redactor';
import type { EndpointAuthOptions, SpanExportRecord, TraceTimelineFrame } from './types';

export const DEFAULT_TRACE_STREAM_MAX_CLIENTS = 4;
export const DEFAULT_TRACE_STREAM_RING_SIZE = 64;
export const DEFAULT_REPLAY_BUFFER_SIZE = 50;

export interface TraceStreamOptions {
  readonly maxClients?: number;
  readonly ringSize?: number;
  readonly replayBufferSize?: number;
  readonly redactor?: Redactor;
}

export interface TraceStreamHub {
  readonly clientCount: number;
  readonly bufferedCount: number;
  push(span: SpanExportRecord, alreadyRedacted?: boolean): void;
  recent(): readonly SpanExportRecord[];
  getRecentTraces(limit?: number): readonly TraceTimelineFrame[];
  getTraceById(traceId: string): TraceTimelineFrame | undefined;
  handler(authOptions?: EndpointAuthOptions): RouteHandler;
  recentTracesHandler(authOptions?: EndpointAuthOptions): RouteHandler;
  traceByIdHandler(authOptions?: EndpointAuthOptions): RouteHandler;
  closeAll(): void;
}

interface TraceStreamClient {
  readonly controller: ReadableStreamDefaultController<Uint8Array>;
  closed: boolean;
}

export function createTraceStreamHub(options: TraceStreamOptions = {}): TraceStreamHub {
  const maxClients = Math.max(1, Math.floor(options.maxClients ?? DEFAULT_TRACE_STREAM_MAX_CLIENTS));
  const ringSize = Math.max(1, Math.floor(options.ringSize ?? DEFAULT_TRACE_STREAM_RING_SIZE));
  const replayBufferSize = Math.max(
    1,
    Math.floor(options.replayBufferSize ?? DEFAULT_REPLAY_BUFFER_SIZE),
  );
  const redactor = options.redactor;
  const encoder = new TextEncoder();

  const ring: SpanExportRecord[] = [];
  const traceMap = new Map<string, { startedAtMs: number; rootSpanName?: string; statusCode?: number; durationMs?: number; spans: SpanExportRecord[] }>();
  const traceOrder: string[] = [];
  const clients = new Set<TraceStreamClient>();

  const sanitizeSpan = (span: SpanExportRecord): SpanExportRecord => {
    if (!redactor || !span.attributes) return span;
    const redactedAttrs = redactor.redactAttributes(span.attributes);
    return {
      ...span,
      ...(redactedAttrs ? { attributes: redactedAttrs } : { attributes: undefined }),
    };
  };

  const formatSseFrame = (span: SpanExportRecord): Uint8Array => {
    return encoder.encode(`data: ${JSON.stringify(span)}\n\n`);
  };

  const removeClient = (client: TraceStreamClient): void => {
    if (client.closed) return;
    client.closed = true;
    clients.delete(client);
    try {
      client.controller.close();
    } catch (err) {
      void err;
    }
  };

  return {
    get clientCount(): number {
      return clients.size;
    },

    get bufferedCount(): number {
      return ring.length;
    },

    push(span: SpanExportRecord, alreadyRedacted = false): void {
      const safeSpan = alreadyRedacted ? span : sanitizeSpan(span);
      if (ring.length >= ringSize) {
        ring.shift();
      }
      ring.push(safeSpan);

      let entry = traceMap.get(safeSpan.traceId);
      if (entry === undefined) {
        if (traceOrder.length >= replayBufferSize) {
          const oldest = traceOrder.shift();
          if (oldest !== undefined) traceMap.delete(oldest);
        }
        entry = { startedAtMs: safeSpan.startTimeMs, spans: [] };
        traceMap.set(safeSpan.traceId, entry);
        traceOrder.push(safeSpan.traceId);
      }
      if (entry.spans.length < 256) {
        entry.spans.push(safeSpan);
      }
      if (safeSpan.kind === 'SERVER' && safeSpan.parentSpanId === undefined) {
        entry.rootSpanName = safeSpan.name;
        entry.statusCode = safeSpan.statusCode;
        entry.durationMs = safeSpan.durationMs;
      }

      if (clients.size === 0) return;
      const frame = formatSseFrame(safeSpan);
      for (const client of clients) {
        if (client.closed) {
          clients.delete(client);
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
      return [...ring];
    },

    getRecentTraces(limit = replayBufferSize): readonly TraceTimelineFrame[] {
      const capped = Math.max(0, Math.min(Math.floor(limit), traceOrder.length));
      const out: TraceTimelineFrame[] = [];
      for (let i = traceOrder.length - capped; i < traceOrder.length; i++) {
        const tid = traceOrder[i]!;
        const entry = traceMap.get(tid);
        if (!entry) continue;
        out.push({
          traceId: tid,
          startedAtMs: entry.startedAtMs,
          ...(entry.rootSpanName !== undefined ? { rootSpanName: entry.rootSpanName } : {}),
          ...(entry.statusCode !== undefined ? { statusCode: entry.statusCode } : {}),
          ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
          spans: [...entry.spans],
        });
      }
      return out;
    },

    getTraceById(traceId: string): TraceTimelineFrame | undefined {
      const entry = traceMap.get(traceId);
      if (!entry) return undefined;
      return {
        traceId,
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
        if (authOptions.authorize) {
          const allowed = await authOptions.authorize(ctx);
          if (!allowed) {
            ctx.status = 403;
            ctx.json({ error: 'Forbidden' }, 403);
            return;
          }
        }

        if (clients.size >= maxClients) {
          ctx.status = 429;
          ctx.json(
            {
              error: 'Too Many Trace Stream Clients',
              code: 'TELEMETRY_TRACE_STREAM_LIMIT',
              maxClients,
            },
            429,
          );
          return;
        }

        const replayParam = ctx.query.replay;
        const replayRaw = Array.isArray(replayParam) ? replayParam[0] : replayParam;
        const replayCount =
          replayRaw !== undefined ? Math.max(0, Math.min(ring.length, Number.parseInt(replayRaw, 10) || 0)) : ring.length;
        const initialSpans = replayCount === ring.length ? ring : ring.slice(ring.length - replayCount);

        let activeClient: TraceStreamClient | undefined;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const client: TraceStreamClient = { controller, closed: false };
            activeClient = client;
            clients.add(client);

            for (const buffered of initialSpans) {
              try {
                controller.enqueue(formatSseFrame(buffered));
              } catch {
                removeClient(client);
                return;
              }
            }

            const sig = ctx.signal;
            if (sig.aborted) {
              removeClient(client);
            } else {
              sig.addEventListener(
                'abort',
                () => {
                  removeClient(client);
                },
                { once: true },
              );
            }
          },
          cancel() {
            if (activeClient) {
              removeClient(activeClient);
            }
          },
        });

        ctx.status = 200;
        ctx.set('Content-Type', 'text/event-stream; charset=utf-8');
        ctx.set('Cache-Control', 'no-cache, no-transform');
        ctx.set('Connection', 'keep-alive');
        await ctx.sendStream(stream);
      };
    },

    recentTracesHandler(authOptions: EndpointAuthOptions = {}): RouteHandler {
      assertEndpointAuth('/_nextrush/traces/recent', authOptions);
      return async (ctx: Context): Promise<void> => {
        if (authOptions.authorize) {
          const allowed = await authOptions.authorize(ctx);
          if (!allowed) {
            ctx.status = 403;
            ctx.json({ error: 'Forbidden' }, 403);
            return;
          }
        }
        const limitRaw = Array.isArray(ctx.query.limit) ? ctx.query.limit[0] : ctx.query.limit;
        const limit = limitRaw !== undefined ? Number.parseInt(limitRaw, 10) || replayBufferSize : replayBufferSize;
        ctx.json({ traces: this.getRecentTraces(limit) }, 200);
      };
    },

    traceByIdHandler(authOptions: EndpointAuthOptions = {}): RouteHandler {
      assertEndpointAuth('/_nextrush/traces/:traceId', authOptions);
      return async (ctx: Context): Promise<void> => {
        if (authOptions.authorize) {
          const allowed = await authOptions.authorize(ctx);
          if (!allowed) {
            ctx.status = 403;
            ctx.json({ error: 'Forbidden' }, 403);
            return;
          }
        }
        const traceId = ctx.params.traceId ?? '';
        const found = this.getTraceById(traceId);
        if (!found) {
          ctx.json({ error: 'Trace not found', traceId }, 404);
          return;
        }
        ctx.json(found, 200);
      };
    },

    closeAll(): void {
      for (const client of Array.from(clients)) {
        removeClient(client);
      }
    },
  };
}
