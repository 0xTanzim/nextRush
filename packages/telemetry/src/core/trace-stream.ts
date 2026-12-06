import type { Context, RouteHandler } from '@nextrush/types';

import { assertEndpointAuth } from './endpoints';
import type { Redactor } from './redactor';
import type { EndpointAuthOptions, SpanExportRecord } from './types';

export const DEFAULT_TRACE_STREAM_MAX_CLIENTS = 4;
export const DEFAULT_TRACE_STREAM_RING_SIZE = 64;

export interface TraceStreamOptions {
  readonly maxClients?: number;
  readonly ringSize?: number;
  readonly redactor?: Redactor;
}

export interface TraceStreamHub {
  readonly clientCount: number;
  readonly bufferedCount: number;
  push(span: SpanExportRecord, alreadyRedacted?: boolean): void;
  recent(): readonly SpanExportRecord[];
  handler(authOptions?: EndpointAuthOptions): RouteHandler;
  closeAll(): void;
}

interface TraceStreamClient {
  readonly controller: ReadableStreamDefaultController<Uint8Array>;
  closed: boolean;
}

export function createTraceStreamHub(options: TraceStreamOptions = {}): TraceStreamHub {
  const maxClients = Math.max(1, Math.floor(options.maxClients ?? DEFAULT_TRACE_STREAM_MAX_CLIENTS));
  const ringSize = Math.max(1, Math.floor(options.ringSize ?? DEFAULT_TRACE_STREAM_RING_SIZE));
  const redactor = options.redactor;
  const encoder = new TextEncoder();

  const ring: SpanExportRecord[] = [];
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

        let activeClient: TraceStreamClient | undefined;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const client: TraceStreamClient = { controller, closed: false };
            activeClient = client;
            clients.add(client);

            for (const buffered of ring) {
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

    closeAll(): void {
      for (const client of Array.from(clients)) {
        removeClient(client);
      }
    },
  };
}
