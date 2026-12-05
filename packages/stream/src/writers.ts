/**
 * @nextrush/stream - Protocol writers
 *
 * Thin formatting wrappers over {@link StreamController}. Each writer differs
 * only in how `write()` encodes its protocol's native unit and how `consume()`
 * maps a raw chunk. All lifecycle (abort, backpressure, close) lives in the
 * controller — not here.
 *
 * See docs/RFC/request-data/003-stream.md §5, §7.
 *
 * @packageDocumentation
 */

import type {
  NDJSONStreamWriter,
  SSEConsumeOptions,
  SSEEvent,
  SSEStreamWriter,
  StreamSource,
  TextStreamWriter,
} from '@nextrush/types';
import { StreamAbortedError } from './errors';
import { formatSSE, formatSSEComment } from './sse-format';
import type { StreamController } from './stream-controller';

const RESOLVED_VOID: Promise<void> = Promise.resolve();

/**
 * Shared base: exposes the controller's abort surface and drives `consume()`.
 *
 * @typeParam T - The unit type each source chunk is mapped to before `write()`.
 */
abstract class BaseWriter<T> {
  protected readonly controller: StreamController;

  constructor(controller: StreamController) {
    this.controller = controller;
  }

  get aborted(): boolean {
    return this.controller.aborted;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  onAbort(fn: () => void): void {
    this.controller.onAbort(fn);
  }

  /** Protocol-specific write of one native unit. */
  abstract write(value: T): Promise<void>;

  /** Map one raw source chunk to this protocol's native unit. */
  protected abstract mapChunk(chunk: unknown): T;

  protected onEnd(): Promise<void> | void {
    return undefined;
  }

  /**
   * Consume an existing producer into this response. Single normalization path;
   * stops and throws `StreamAbortedError` if the client disconnects mid-consume.
   */
  async consume(source: StreamSource<unknown>): Promise<void> {
    const iterator = this.controller.normalize(source);
    let completed = false;
    try {
      for (;;) {
        const result: IteratorResult<unknown> = await iterator.next();
        if (result.done) {
          completed = true;
          return;
        }
        const p = this.write(this.mapChunk(result.value));
        if (p !== RESOLVED_VOID) await p;
      }
    } finally {
      if (completed) {
        await this.onEnd();
      }
      await iterator.return?.(undefined);
    }
  }
}

/** Raw text/byte writer for `ctx.stream()`. */
export class TextWriter
  extends BaseWriter<string | Uint8Array>
  implements TextStreamWriter
{
  write(chunk: string | Uint8Array): Promise<void> {
    return typeof chunk === 'string'
      ? this.controller.enqueueText(chunk)
      : this.controller.enqueue(chunk);
  }

  protected mapChunk(chunk: unknown): string | Uint8Array {
    return chunk as string | Uint8Array;
  }
}

/** Server-Sent Events writer for `ctx.sse()`. */
export class SSEWriter extends BaseWriter<SSEEvent> implements SSEStreamWriter {
  readonly lastEventId: string | undefined;
  private _decoder: TextDecoder | undefined;
  private _consumeEvents = false;

  constructor(controller: StreamController, lastEventId?: string) {
    super(controller);
    this.lastEventId = lastEventId;
  }

  write(event: SSEEvent): Promise<void> {
    return this.controller.enqueueText(formatSSE(event));
  }

  comment(text?: string): Promise<void> {
    return this.controller.enqueueText(formatSSEComment(text));
  }

  writeBatch(events: readonly SSEEvent[]): Promise<void> {
    if (events.length === 0) {
      return this.aborted ? Promise.reject(new StreamAbortedError()) : RESOLVED_VOID;
    }
    let out = '';
    for (let i = 0; i < events.length; i++) {
      out += formatSSE(events[i]!);
    }
    return this.controller.enqueueText(out);
  }

  override consume(
    source: StreamSource<string | Uint8Array>,
    options?: { mode?: 'chunks' },
  ): Promise<void>;
  override consume(
    source: StreamSource<SSEEvent>,
    options: { mode: 'events' },
  ): Promise<void>;
  override consume(
    source: StreamSource<unknown>,
    options?: SSEConsumeOptions,
  ): Promise<void> {
    this._consumeEvents = options?.mode === 'events';
    return super.consume(source).finally(() => {
      this._consumeEvents = false;
    });
  }

  protected mapChunk(chunk: unknown): SSEEvent {
    if (this._consumeEvents) {
      return chunk as SSEEvent;
    }
    const data =
      chunk instanceof Uint8Array
        ? (this._decoder ??= new TextDecoder('utf-8')).decode(chunk, { stream: true })
        : (chunk as string);
    return { data };
  }

  protected override async onEnd(): Promise<void> {
    if (this._decoder !== undefined) {
      const tail = this._decoder.decode();
      this._decoder = undefined;
      if (tail.length > 0 && !this.aborted) {
        await this.write({ data: tail });
      }
    }
  }
}

/** Newline-delimited JSON writer for `ctx.ndjson()`. */
export class NDJSONWriter extends BaseWriter<unknown> implements NDJSONStreamWriter {
  write(value: unknown): Promise<void> {
    return this.controller.enqueueText(`${JSON.stringify(value)}\n`);
  }

  writeBatch(values: readonly unknown[]): Promise<void> {
    if (values.length === 0) {
      return this.aborted ? Promise.reject(new StreamAbortedError()) : RESOLVED_VOID;
    }
    let out = '';
    for (let i = 0; i < values.length; i++) {
      out += `${JSON.stringify(values[i])}\n`;
    }
    return this.controller.enqueueText(out);
  }

  protected mapChunk(chunk: unknown): unknown {
    return chunk;
  }
}
