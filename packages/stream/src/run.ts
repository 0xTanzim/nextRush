import { NextRushError } from '@nextrush/errors';
import { STREAM_OBSERVER_KEY } from '@nextrush/stage-meta';
import type {
  Context,
  NDJSONStreamWriter,
  SSEStreamOptions,
  SSEStreamWriter,
  StreamOptions,
  StreamRun,
  TextStreamWriter,
} from '@nextrush/types';
import { StreamAbortedError } from './errors';
import { STREAM_SINK_KEY } from './symbols';
import {
  StreamController,
  type StreamSink,
  type StreamTelemetryBridge,
} from './stream-controller';
import { NDJSONWriter, SSEWriter, TextWriter } from './writers';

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

const byteSize = (chunk?: Uint8Array): number => chunk?.byteLength ?? 0;

const BYTE_QUEUING_STRATEGY: QueuingStrategy<Uint8Array> = {
  highWaterMark: 65536,
  size: byteSize,
};

function runStream<W>(
  ctx: StreamCapableContext,
  contentType: string,
  makeWriter: (controller: StreamController) => W,
  run: (writer: W) => void | Promise<void>,
  isSSE = false,
  options?: StreamOptions & SSEStreamOptions,
): Promise<void> {
  ctx.set('Content-Type', contentType);
  if (isSSE) {
    ctx.set('Cache-Control', 'no-cache, no-transform');
    ctx.set('X-Accel-Buffering', 'no');
  }

  const controller = new StreamController(ctx.signal);
  const streamObs = (ctx as unknown as Partial<Record<symbol, StreamTelemetryBridge>>)[STREAM_OBSERVER_KEY];
  if (streamObs !== undefined) {
    controller.attachTelemetry(streamObs);
  }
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
          if (
            err instanceof StreamAbortedError ||
            (err instanceof Error && err.name === 'StreamAbortedError')
          ) {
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
      start(rsController: ReadableStreamDefaultController<Uint8Array>): void {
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
  let resolveReady: () => void = () => undefined;
  let rejectReady: (err: unknown) => void = () => undefined;
  const readyPromise = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  const ensureStarted = (): void => {
    if (started) return;
    started = true;
    sendPromise = ctx.sendStream(readable);
    resolveReady();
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
      if (
        err instanceof StreamAbortedError ||
        (err instanceof Error && err.name === 'StreamAbortedError')
      ) {
        ensureStarted();
        controller.close();
      } else if (sendPromise === undefined) {
        started = true;
        controller.discard();
        rejectReady(err);
      } else {
        controller.error(err);
      }
    }
  })();

  if (sendPromise !== undefined) {
    return sendPromise;
  }

  return readyPromise.then(() => sendPromise);
}

export function runTextStream(
  ctx: StreamCapableContext,
  run: StreamRun<TextStreamWriter>,
  options?: StreamOptions,
): Promise<void> {
  return runStream(ctx, CONTENT_TYPE.text, (c) => new TextWriter(c), run, false, options);
}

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

export function runNDJSONStream(
  ctx: StreamCapableContext,
  run: StreamRun<NDJSONStreamWriter>,
  options?: StreamOptions,
): Promise<void> {
  return runStream(ctx, CONTENT_TYPE.ndjson, (c) => new NDJSONWriter(c), run, false, options);
}

function assertStreamSinkCapable(ctx: unknown): asserts ctx is StreamCapableContext {
  if (
    ctx === null ||
    typeof ctx !== 'object' ||
    typeof (ctx as SinkCapableContext)[STREAM_SINK_KEY] !== 'function'
  ) {
    throw new NextRushError(
      'Cannot stream response: context does not implement STREAM_SINK_KEY.',
      {
        code: 'NR_STREAM_SINK_MISSING',
        status: 500,
        fix: 'Pass a NextRush adapter Context (Node, Bun, Deno, Edge, or UniversalWebContext) implementing [STREAM_SINK_KEY].',
      },
    );
  }
}

export async function stream(
  ctx: Context | StreamCapableContext,
  fn: StreamRun<TextStreamWriter>,
  options?: StreamOptions,
): Promise<void> {
  assertStreamSinkCapable(ctx);
  return runTextStream(ctx, fn, options);
}

export async function sse(
  ctx: Context | StreamCapableContext,
  fn: StreamRun<SSEStreamWriter>,
  options?: SSEStreamOptions,
): Promise<void> {
  assertStreamSinkCapable(ctx);
  return runSSEStream(ctx, fn, options);
}

export async function ndjson(
  ctx: Context | StreamCapableContext,
  fn: StreamRun<NDJSONStreamWriter>,
  options?: StreamOptions,
): Promise<void> {
  assertStreamSinkCapable(ctx);
  return runNDJSONStream(ctx, fn, options);
}
