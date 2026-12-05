/**
 * @nextrush/stream - Run orchestration
 *
 * Wires a protocol writer to a Web `ReadableStream` and ships it through the
 * adapter's `ctx.sendStream()` primitive. Runtime-agnostic: identical code path
 * on Node (eager pump) and Bun/Deno/Edge (lazy Response body).
 *
 * See docs/RFC/request-data/003-stream.md §5, §6.
 *
 * @packageDocumentation
 */

import type {
  NDJSONStreamWriter,
  SSEStreamOptions,
  SSEStreamWriter,
  StreamOptions,
  StreamRun,
  TextStreamWriter,
} from '@nextrush/types';
import { StreamAbortedError } from './errors';
import { STREAM_SINK_KEY, StreamController, type StreamSink } from './stream-controller';
import { NDJSONWriter, SSEWriter, TextWriter } from './writers';

/**
 * Minimal Context surface `@nextrush/stream` needs. The concrete adapter
 * `Context` satisfies this structurally; kept narrow so unit tests can supply a
 * lightweight fake.
 */
export interface StreamCapableContext {
  readonly signal: AbortSignal;
  get?(field: string): string | undefined;
  set(field: string, value: string | number | string[]): void;
  sendStream(source: ReadableStream<Uint8Array>): Promise<void>;
}

interface SinkCapableContext extends StreamCapableContext {
  [STREAM_SINK_KEY]?: () => StreamSink | undefined;
}

const CONTENT_TYPE = {
  text: 'text/plain; charset=utf-8',
  sse: 'text/event-stream; charset=utf-8',
  ndjson: 'application/x-ndjson; charset=utf-8',
} as const;

const byteSize = (chunk: Uint8Array): number => chunk.byteLength;

const BYTE_QUEUING_STRATEGY: QueuingStrategy<Uint8Array> = {
  highWaterMark: 65536,
  size: byteSize,
};

function runStream<W>(
  ctx: StreamCapableContext,
  contentType: string,
  makeWriter: (controller: StreamController) => W,
  run: (writer: W) => Promise<void>,
  isSSE = false,
  options?: StreamOptions & SSEStreamOptions,
): Promise<void> {
  ctx.set('Content-Type', contentType);
  if (isSSE) {
    ctx.set('Cache-Control', 'no-cache, no-transform');
    ctx.set('X-Accel-Buffering', 'no');
  }

  const controller = new StreamController(ctx.signal);
  const writer = makeWriter(controller);
  const sinkFactory = (ctx as SinkCapableContext)[STREAM_SINK_KEY];
  const sink = sinkFactory !== undefined ? sinkFactory.call(ctx) : undefined;

  if (isSSE && options?.heartbeatMs !== undefined && options.heartbeatMs > 0) {
    const commentText = options.heartbeatComment ?? 'keep-alive';
    controller.startHeartbeat(options.heartbeatMs, () =>
      (writer as unknown as SSEWriter).comment(commentText),
    );
  }

  if (sink !== undefined) {
    controller.attachSink(sink);
    return sink.drive(
      async (): Promise<void> => {
        try {
          await run(writer);
          controller.close();
        } catch (err) {
          if (err instanceof StreamAbortedError) {
            controller.close();
          } else {
            controller.error(err);
            throw err;
          }
        }
      },
      (): void => {
        controller.onCancel();
      },
    );
  }

  const strategy =
    options?.highWaterMark !== undefined
      ? { highWaterMark: options.highWaterMark, size: byteSize }
      : BYTE_QUEUING_STRATEGY;

  const readable = new ReadableStream<Uint8Array>(
    {
      start(rsController): void {
        controller.attach(rsController);
      },
      pull(): void {
        controller.onPull();
      },
      cancel(reason): void {
        controller.onCancel(reason);
      },
    },
    strategy,
  );

  let started = false;
  let sendPromise: Promise<void> | undefined;
  let resolveReady: (() => void) | undefined;
  let rejectReady: ((err: unknown) => void) | undefined;

  const ensureStarted = (): void => {
    if (started) return;
    started = true;
    sendPromise = ctx.sendStream(readable);
    resolveReady?.();
  };

  if (options?.flushHeaders === true) {
    ensureStarted();
  } else {
    controller.setOnFirstWrite(ensureStarted);
  }

  void (async (): Promise<void> => {
    try {
      await run(writer);
      ensureStarted();
      controller.close();
    } catch (err) {
      if (err instanceof StreamAbortedError) {
        ensureStarted();
        controller.close();
      } else if (!started) {
        started = true;
        controller.close();
        rejectReady?.(err);
      } else {
        controller.error(err);
      }
    }
  })();

  if (started) {
    return sendPromise!;
  }

  return new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  }).then(() => sendPromise);
}

/** Implements `ctx.stream()`. */
export function runTextStream(
  ctx: StreamCapableContext,
  run: StreamRun<TextStreamWriter>,
  options?: StreamOptions,
): Promise<void> {
  return runStream(ctx, CONTENT_TYPE.text, (c) => new TextWriter(c), run, false, options);
}

/** Implements `ctx.sse()`. */
export function runSSEStream(
  ctx: StreamCapableContext,
  run: StreamRun<SSEStreamWriter>,
  options?: SSEStreamOptions,
): Promise<void> {
  return runStream(
    ctx,
    CONTENT_TYPE.sse,
    (c) => new SSEWriter(c, ctx.get?.('last-event-id')),
    run,
    true,
    options,
  );
}

/** Implements `ctx.ndjson()`. */
export function runNDJSONStream(
  ctx: StreamCapableContext,
  run: StreamRun<NDJSONStreamWriter>,
  options?: StreamOptions,
): Promise<void> {
  return runStream(ctx, CONTENT_TYPE.ndjson, (c) => new NDJSONWriter(c), run, false, options);
}
